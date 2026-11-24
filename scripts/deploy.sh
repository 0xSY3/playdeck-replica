#!/bin/sh
# Puts the agent on its Sprite and runs it as a service, so it comes back after a pause. Needs `sprite login` first.
# The URL keeps its default (members of the organisation only); making it public is a separate, deliberate step:
#   sprite config update --url-auth public
set -eu
NAME="${SPRITE_NAME:-playdeck}"
APP=/home/sprite/app
cd "$(dirname "$0")/.."

sprite list | grep -qw "$NAME" || sprite create --skip-console --label playdeck "$NAME"
sprite exec -s "$NAME" --no-stdin -- mkdir -p "$APP"
sprite file push -s "$NAME" -p package.json "$APP/package.json"
sprite file push -s "$NAME" -p -r ./src/ "$APP/src/"
sprite file push -s "$NAME" -p -r ./public/ "$APP/public/"
if sprite exec -s "$NAME" --no-stdin -- sprite-env services get web >/dev/null 2>&1; then
  sprite exec -s "$NAME" --no-stdin -- sprite-env services restart web
else
  sprite exec -s "$NAME" --no-stdin -- sprite-env services create web --cmd node --args src/server.js --dir "$APP" --http-port 8080
fi
sprite exec -s "$NAME" --no-stdin -- curl -fsS localhost:8080/health
