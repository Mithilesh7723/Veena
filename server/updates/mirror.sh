#!/usr/bin/env bash
# This key can push only to the distribution repository. Never push app history.
set -euo pipefail
tag=$1
folder=$2
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
repo=Mithilesh7723/Veena-Releases
url=https://github.com/$repo/releases/download/$tag
apk=Veena-$tag-release.apk
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
if ! curl -fsSL "$url/$apk.sha256" -o "$tmp/checksum"; then
  umask 077
  printf '%s\n' "${VEENA_RELEASES_DEPLOY_KEY:?}" > "$tmp/key"
  unset VEENA_RELEASES_DEPLOY_KEY
  echo 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' > "$tmp/hosts"
  export GIT_SSH_COMMAND="ssh -i $tmp/key -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$tmp/hosts"
  git clone --no-tags --depth 1 --branch main "git@github.com:$repo.git" "$tmp/dist"
  if ! git -C "$tmp/dist" ls-remote --exit-code origin "refs/tags/$tag" >/dev/null; then
    git -C "$tmp/dist" push origin "HEAD:refs/tags/$tag"
  fi
  for i in {1..50}; do
    sleep 6
    if curl -fsL "$url/$apk.sha256" -o "$tmp/checksum"; then break; fi
  done
fi
cmp "$folder/$apk.sha256" "$tmp/checksum"
curl --retry 3 -fsSL "$url/$apk" -o "$tmp/$apk"
cmp "$folder/$apk" "$tmp/$apk"
echo "Verified identical public APK and checksum for $tag"
