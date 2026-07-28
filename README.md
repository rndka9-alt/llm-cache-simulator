# llm-cache-simulator

LLM 요청 시퀀스를 재생해 프롬프트 캐시 정책별 적중량과 비용 효율을 비교하는 독립 시뮬레이터다. RisuAI 전역 객체나 plugin storage 없이 실행되며, 시나리오와 정책을 코드 또는 JSON 입력으로 조합할 수 있다.

## 시작하기

```bash
npm install
npm test
npm run sim:run -- examples/sim/basic.json
```

## 구조

- `src/sim/`: 정책과 캐시 백엔드를 조합하는 순수 시뮬레이션 코어
- `src/sim-runner/`: JSON 입력, 기본 정책, CLI를 제공하는 실행 계층
- `src/sim-runner/presets/`: 비교 기준으로 사용할 버전 고정 정책 프리셋

기본 `production` 정책은 `production-v016` 프리셋을 사용한다. 이 프리셋은 해당 버전의 플래너 동작을 고정한 비교군이며, 저장소의 읽기·쓰기 생명주기는 포함하지 않는다.

코드에서 임의 정책을 실험할 때는 `ReplayCachePolicyFactory`를 구현해 `simulate`에 전달한다. JSON 실행기는 현재 `production`과 `no-cache` 비교군을 제공한다.

## 웹 UI

브라우저 안에서 `.risup`/`.risupreset`을 디코딩하고 민감한 본문을 숫자 레이아웃으로 환원한 뒤 시뮬레이션할 수 있다. 웹 패키지는 npm workspace와 분리되어 있다.

```bash
npm install --prefix web
npm run web:dev
npm run web:build
```

## 버전 관리

Git dependency 설치 시 `prepare`가 package build를 생성한다. 첫 tag는 현재 package version을 사용하고, 이후부터 변경 범위에 맞는 SemVer 단계를 선택한다.

```bash
./version.sh current
./version.sh patch
./version.sh minor
./version.sh major
```

스크립트는 clean `main` branch에서 검증, release commit, annotated tag 생성 후 `main`과 해당 tag만 origin에 atomic push한다. GitHub Release는 생성하지 않는다.
