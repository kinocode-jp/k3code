"""APK 内の既定値を配布元の Firebase 設定と照合する。値はログに出さない。"""
import json
import re
import sys

with open(sys.argv[1], encoding="utf-8") as file:
    config = json.load(file)
project = config["project_info"]
client = next(c for c in config["client"]
              if c["client_info"]["android_client_info"]["package_name"] == "jp.kinocode.k3code")
expected = {
    "google_app_id": client["client_info"]["mobilesdk_app_id"],
    "gcm_defaultSenderId": project["project_number"],
    "project_id": project["project_id"],
    "google_api_key": client["api_key"][0]["current_key"],
}
if (expected["project_id"] != "k3-code" or not expected["gcm_defaultSenderId"].isdigit()
        or not expected["google_app_id"].startswith("1:" + expected["gcm_defaultSenderId"] + ":android:")):
    sys.exit("Firebase プロジェクトが不正です")
values = {}
name = None
for line in sys.stdin:
    if line.strip().startswith("resource "):
        match = re.search(r"\bstring/(\w+)", line)
        name = match[1] if match else None
    elif name in expected and line.strip().startswith("() "):
        values[name] = line.strip()[3:]
for key, value in expected.items():
    if not value.strip() or values.get(key) != json.dumps(value):
        sys.exit("APK の Firebase 設定が欠落または不一致です: " + key)
