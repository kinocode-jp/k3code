"""配布前に Google の認証と FCM 送信権限を検証する。端末には送信しない。"""
import base64
import json
import subprocess
import sys
import time
import urllib.parse
import urllib.request


def encoded(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=")


def post(url, data, headers):
    request = urllib.request.Request(url, data, headers)
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)


def check(env):
    if env["FCM_PROJECT_ID"] != "k3-code":
        raise ValueError()
    now = int(time.time())
    endpoint = "https://oauth2.googleapis.com/token"
    claims = dict(iss=env["FCM_CLIENT_EMAIL"], aud=endpoint, iat=now, exp=now + 300,
                  scope="https://www.googleapis.com/auth/firebase.messaging")
    body = encoded(b'{"alg":"RS256","typ":"JWT"}') + b"." + encoded(json.dumps(claims).encode())
    key = env["FCM_PRIVATE_KEY"].replace("\\n", "\n").encode()
    # 鍵は標準入力に限定する。署名対象は公開情報だけ。
    import tempfile
    with tempfile.TemporaryDirectory() as directory:
        path = directory + "/claims"
        with open(path, "wb") as file:
            file.write(body)
        signature = subprocess.run(
            ["openssl", "dgst", "-sha256", "-sign", "/dev/stdin", "-passin", "pass:", path],
            input=key, capture_output=True, check=True, timeout=5,
        ).stdout
    form = urllib.parse.urlencode(dict(grant_type="urn:ietf:params:oauth:grant-type:jwt-bearer",
                                      assertion=body + b"." + encoded(signature)))
    token = post(endpoint, form.encode(), {})["access_token"]
    post("https://fcm.googleapis.com/v1/projects/k3-code/messages:send",
         json.dumps({"validate_only": True, "message": {"topic": "k3-check", "data": {"test": "1"}}}).encode(),
         {"Authorization": "Bearer " + token, "Content-Type": "application/json"})


if __name__ == "__main__":
    try:
        data = json.load(sys.stdin)
        if "services" in data:
            services = data["services"]
            if services["caddy"]["environment"]["RELAY_DOMAIN"] != "relay.k3.kinocode.jp":
                sys.exit(0)
            check(services["relay"]["environment"])
        else:
            check(dict(FCM_PROJECT_ID=data["project_id"], FCM_CLIENT_EMAIL=data["client_email"],
                       FCM_PRIVATE_KEY=data["private_key"]))
    except Exception:
        sys.exit("FCM の認証・送信権限を確認できないため、更新を停止しました。")
