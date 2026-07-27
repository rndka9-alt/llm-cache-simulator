#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "사용법: ./version.sh [current|patch|minor|major]"
  echo "  current: package.json의 현재 버전을 그대로 tag"
  echo "  patch|minor|major: 버전 변경 후 검증·커밋·tag·push"
}

if [ "$#" -gt 1 ]; then
  usage >&2
  exit 1
fi

VERSION_MODE="${1:-patch}"
case "${VERSION_MODE}" in
  current | patch | minor | major) ;;
  *)
    usage >&2
    exit 1
    ;;
esac

SCRIPT_DIRECTORY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIRECTORY}"

CURRENT_BRANCH="$(git branch --show-current)"
if [ "${CURRENT_BRANCH}" != "main" ]; then
  echo "버전 tag는 main branch에서만 생성할 수 있습니다." >&2
  exit 1
fi

if [ -n "$(git status --porcelain)" ]; then
  echo "버전을 변경하기 전에 working tree를 정리해야 합니다." >&2
  exit 1
fi

git remote get-url origin >/dev/null

CURRENT_VERSION="$(node -p 'require("./package.json").version')"
if [[ ! "${CURRENT_VERSION}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "지원하지 않는 package version입니다: ${CURRENT_VERSION}" >&2
  exit 1
fi

CURRENT_TAG="v${CURRENT_VERSION}"
IFS="." read -r MAJOR_VERSION MINOR_VERSION PATCH_VERSION <<<"${CURRENT_VERSION}"

case "${VERSION_MODE}" in
  current)
    NEXT_VERSION="${CURRENT_VERSION}"
    ;;
  major)
    NEXT_VERSION="$((MAJOR_VERSION + 1)).0.0"
    ;;
  minor)
    NEXT_VERSION="${MAJOR_VERSION}.$((MINOR_VERSION + 1)).0"
    ;;
  patch)
    NEXT_VERSION="${MAJOR_VERSION}.${MINOR_VERSION}.$((PATCH_VERSION + 1))"
    ;;
esac

NEXT_TAG="v${NEXT_VERSION}"
if git show-ref --verify --quiet "refs/tags/${NEXT_TAG}"; then
  echo "이미 존재하는 tag입니다: ${NEXT_TAG}" >&2
  exit 1
fi

if [ "${VERSION_MODE}" != "current" ] && ! git show-ref --verify --quiet "refs/tags/${CURRENT_TAG}"; then
  echo "현재 package version의 tag가 없습니다: ${CURRENT_TAG}" >&2
  echo "첫 tag라면 ./version.sh current를 먼저 실행하세요." >&2
  exit 1
fi

echo "${CURRENT_TAG} → ${NEXT_TAG} (${VERSION_MODE})"

if [ "${VERSION_MODE}" != "current" ]; then
  npm version "${NEXT_VERSION}" --no-git-tag-version >/dev/null
fi

npm run verify

if [ "${VERSION_MODE}" != "current" ]; then
  git add package.json package-lock.json
  git commit -m "release: ${NEXT_TAG}"
fi

git tag -a "${NEXT_TAG}" -m "${NEXT_TAG}"
git push --atomic origin main "${NEXT_TAG}"

echo "버전 tag 생성 완료: ${NEXT_TAG}"
