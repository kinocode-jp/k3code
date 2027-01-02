const players = new Map<string, number>();

export function retainRelayPlayback(uri: string | null) {
  if (!uri || !/^(?:http:\/\/127\.0\.0\.1:|content:\/\/)/u.test(uri)) return;
  const token = uri.split("/")[3];
  if (!token || token.length !== 36) return;
  players.set(token, (players.get(token) ?? 0) + 1);
  return () => {
    const remaining = (players.get(token) ?? 1) - 1;
    if (remaining > 0) players.set(token, remaining);
    else players.delete(token);
  };
}

export const hasRelayPlayer = (token: string) => players.has(token);
