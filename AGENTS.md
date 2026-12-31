<!-- repo-navigation:begin -->
# minimax-h3-video 작업 지침

GPU 수와 번호는 자동으로 확인합니다. 실행할 때는 아래 두 명령 중 하나만 고릅니다.

먼저 `README.md`를 읽는다. 더 필요하면 `docs/ARCHITECTURE.md`(설계와 모듈 연결), `docs/code-atlas.md`(데이터 흐름과 바꿀 때 영향받는 곳)를 본다. 고칠 파일이 있는 폴더에 `AGENTS.md`가 따로 있으면 그 규칙을 먼저 따른다.

## 명령

저장소 맨 위 폴더에서 실행한다.

```bash
npm ci                       # 의존성 설치, `node_modules`가 없을 때만
npm run build                # node scripts/build-ui.mjs
npm run test:studio          # node tests/e2e/video_studio.mjs
npm run test:navigation      # node tests/e2e/project_navigation.mjs
npm run install:studio       # python3 scripts/install-video-tools.py
npm run test:reference       # node tests/e2e/reference_studio.mjs
npm run install:hyperframes  # node scripts/install-hyperframes.mjs
npm run test:hyperframes     # PYTHONPATH=src python3 -m unittest discover -s tests -p test_motion.py -v
```

## 고치는 곳

- `src/h3video/cli.py`: 명령 진입
- `src/h3video/config.py`: 설정·등록
- `shortform/src/main.js`: 시작 파일
- `shortform/shorts/cli.py`: 명령 진입
- `shortform/index.html`: 화면과 스타일
- `shortform/src/ai/generate.js`: 결과 파일을 만드는 스크립트
- `scripts/build-ui.mjs`: 결과 파일을 만드는 스크립트
- `scripts/serve.sh`
- `tests/`: 검사. 동작을 바꾸면 그 동작을 확인하는 검사도 함께 고친다.

## 일하는 규칙

- 질문에는 답만 한다. 고치라는 말이 있을 때 고치고, 시킨 범위만 바꾼다.
- 시작할 때 `git status --short`를 본다. 내가 바꾸지 않은 변경은 그대로 두고, 내 파일만 골라 커밋한다.
- 파일 이름, 명령, 숫자는 기억이 아니라 파일을 열어 확인하고 쓴다. 확인하지 못한 것은 확인하지 못했다고 적는다.
- 비밀번호, 토큰, 개인 자료는 커밋과 출력에 넣지 않는다. 커밋 문구와 파일에 AI 도구 이름이나 서명을 넣지 않는다.

## 끝내는 기준

1. 바꾼 뒤 `npm run build`를 실행했고 통과했다. 실패하면 출력 그대로 보고하고 원인을 고친다.
2. 화면을 바꿨으면 폭 390px과 1280px에서 글자 넘침, 가로 스크롤, 콘솔 오류가 없는지 봤다.
3. 커밋하고 push한 뒤 `git ls-remote origin HEAD`가 내 커밋과 같은지 확인했다.
4. 보고에 바뀐 점, 실행한 명령과 결과, 하지 못한 확인을 적었다.
<!-- repo-navigation:end -->

## 함께 묶은 오픈 소스

- [Mediabunny](https://github.com/Vanilagy/mediabunny) 1.61.3과 `@mediabunny/aac-encoder` 1.61.3(MPL-2.0)은 영상 작업실의 파일 형식 변환에 쓴다. 브라우저가 AAC를 만들 수 없을 때 쓰는 FFmpeg의 libavcodec은 LGPL-2.1 이상이다.
  - `/video-maker/#media-convert`를 여는 단추는 `src/h3video/ui.html`, 변환과 고지는 `shortform/src/remix/studio.js`, 스타일은 같은 폴더의 `convert.css`에 있다. `shortform/build-remix.mjs`가 이 진입점과 숏츠 편집실을 `remix-bundle.js` 하나로 묶는다. `/shorts/`는 `index.js`를 직접 쓰므로 변환기는 포함하지 않는다.
  - 변환 뒤 영상이나 소리가 빠지지 않게 `Conversion.isValid`와 `utilizedTracks`를 함께 확인한다. 버전을 바꿀 때는 화면의 원본 코드 링크와 `shortform/THIRD_PARTY_NOTICES.md`도 맞춘다.
  - 루트에서 `npm run build && node tests/e2e/media-convert.mjs`를 실행한다. 서버 없이 Chrome과 FFmpeg로 폭 390·820·1280px에서 다섯 형식의 미리보기와 내려받은 파일의 코덱·길이, 무음 입력, 중지 후 재시도를 확인한다.

- 말 없는 구간 빼기: FableCut(https://github.com/ronak-create/FableCut, 커밋 `76a514d`, MIT)의 `silence.js`·`ducking.js` 가운데 소리 크기 재기와 조용한 구간 계산만 `shortform/src/remix/quiet.js`로 옮겼다. 라이선스 전문은 `shortform/THIRD_PARTY_NOTICES.md`에 있다.
  - 화면은 `shortform/src/remix/index.js`의 `quietCard`(숏츠 편집실 > 대본 편집)이다. `/shorts/`와 `/video-maker/`가 같은 편집실을 함께 쓰므로 고치면 둘 다 다시 빌드한다.
  - 한 줄이 여러 토막으로 나뉘면 뒤 토막에 `cont`가 붙고 `core.js`의 `captions`가 자막 하나로 합친다. `cont`를 지우면 SRT에 같은 자막이 되풀이된다.
  - 검사: `cd shortform && npm run test:js && npm run build && node tests/e2e/quiet.mjs`(서버 없이 크롬과 ffmpeg로 저장한 영상의 길이와 무음까지 확인한다).

- 효과음 95개: sfx-kit(https://github.com/wyzowl/sfx-kit, 커밋 `92780e7`, CC0)과 uisfx 0.4.0(https://www.npmjs.com/package/uisfx)의 arcade 묶음 소리. mp3와 목록은 `src/h3video/studio/sfx/`에 한 벌만 두고 `/shorts/`와 `/video-maker/`, 파이썬 렌더러가 함께 쓴다.
  - 화면은 `src/h3video/studio/sfx.js`·`sfx.css`(공용)이고, 숏폼은 `shortform/src/main.js`의 `mountSfx`, 영상 편집실은 `src/h3video/studio/editor.js`의 자막·소리 탭이 부른다.
  - `at`은 소리가 가장 크게 닿는 순간이고 `catalog.json`의 `sync`만큼 앞에서 재생을 시작한다. 이 계산은 `shortform/src/core/plan.js`, `shortform/shorts/plan.py`, `src/h3video/studio.py`에 있으니 고칠 때 셋을 함께 고친다.
  - 소리를 바꿀 때는 `python3 shortform/scripts/build-sfx.py <sfx-kit 폴더> <uisfx 패키지 폴더>`로 다시 만든다. 소리 이름(`id`)은 저장한 작업에 남으므로 없애거나 바꾸지 않는다.
  - 검사: `cd shortform && npm test && npm run build && node tests/e2e/sfx.mjs`, 저장소 루트에서 `python3 -m unittest tests.test_video_studio`, `npm run build && node tests/e2e/sfx_editor.mjs`.

- 장면 전환 12개: GL Transitions(https://github.com/gl-transitions/gl-transitions, 커밋 `938f483`, MIT). `/shorts/`의 모양·화질 > 장면 전환이 쓴다. 고지는 `shortform/THIRD_PARTY_NOTICES.md`와 앱에 함께 올라가는 `shortform/public/gl-transitions-license.txt`에 있다.
  - 효과를 더하거나 값을 바꿀 때는 `shortform/scripts/build-transitions.mjs`의 `PICK`을 고치고 `node scripts/build-transitions.mjs <gl-transitions 폴더>`로 `src/render/transitions-data.js`를 다시 만든다. 이 스크립트는 MIT 표기가 없는 효과에서 멈춘다(원본에는 BSD 효과도 있다). 이름(`id`)은 `schema/job.schema.json`의 `transition` 목록과 같아야 하고, 저장한 작업에 남으므로 바꾸지 않는다.
  - 전환 자리는 `src/render/draw.js`의 `findJoins`가 정한다. 컷을 가운데 두고 앞뒤로 반씩 쓰며, 잘라 낸 부분이 나오지 않게 멈춘 화면을 겹친다. 영상 길이와 소리·자막 시각은 바꾸지 않는다.
  - WebGL이 없으면 겹치기로 그린다. 실시간 녹화(WebCodecs가 없는 브라우저)와 명령줄 렌더에는 전환이 들어가지 않는다.
  - `/video-maker/`의 장면 전환은 이것과 따로이며 `src/h3video/studio.py`가 ffmpeg `xfade`로 그린다.
  - 검사: `cd shortform && npm test && npm run build && node tests/e2e/transitions.mjs`(저장한 영상에서 프레임을 뽑아 본다).

<!-- guide-maintenance:begin -->
## 작업 지침을 갱신할 때

- 화면과 동작을 연결하는 지점을 확인한다. 대표 항목을 열고 원래 목록으로 돌아왔을 때 선택 상태와 뒤로 가기가 의도한 대로 동작하는지 검사한다. (`shortform/index.html`, `shortform/src/main.js`, `tests/test_cli.py`)
- `package.json`을 바꾸면 `npm run build`의 실행 조건과 통과 기준을 확인한다. 원본과 생성물의 위치, 검증 명령, 배포 절차가 달라지면 이 문서도 고친다.
- 디자인 시안을 적용할 때는 해당 `DESIGN.md`를 참고하고 시안 이름, 적용 화면, 휴대폰과 태블릿에서 확인할 동작을 여기에 적는다.
- 새 저장소를 만들면 그 코드와 설정을 조사해 첫 커밋에 루트 `AGENTS.md`를 포함한다. 목적, 편집 원본과 생성물, 검증한 명령과 통과 기준, 해당하는 배포 절차를 적고 첫 푸시 후 원격 파일을 확인한다.
<!-- guide-maintenance:end -->

<!-- local-model:begin -->
## 로컬 모델에 맡겨 볼 일

새 PC에서 Muse Glimmer 30B나 Qwen4-35B-A3B 같은 로컬 모델로 작업할 때 이 목록에서 고른다. 두 모델은 글과 이미지를 읽고 글만 쓴다. 이 저장소에서 돌려 본 기록은 아직 없으니(2026-12-29) 한 번에 한 가지만 맡기고, 위 규칙과 검사로 결과를 확인한다.

- `src/h3video/studio/local-llm.js`로 로컬 모델을 연결해 `src/h3video/studio/prompt-helper.js`의 영상 요청문 작성 실행
- `src/h3video/rewrite.py`의 출력 검사에서 빠진 항목과 길이 불일치를 `tests/test_rewrite.py`에 추가
- `src/h3video/jobs.py`와 `src/h3video/recovery.py`의 끊긴 작업 처리를 `tests/test_recovery.py`로 점검
- `shortform/src/ai/generate.js`의 `h3videoSize`와 `genShortEdge` 경계 값 시험 작성
- `shortform/shorts/claude.py`의 `plan`을 로컬 모델 주소로 돌려 만든 JSON을 `shortform/shorts/spec.py`의 `check_spec`으로 검사
- `src/h3video/cli.py`의 도움말과 `USAGE.md`의 선택 항목 대조
- `docs/BUG-LEDGER.json`에서 증상이 비슷한 기록을 묶고 `docs/BUG-LEDGER.md`와 다른 곳 찾기
- 영상 편집 화면 캡처에서 깨진 단추와 넘친 글자를 찾아 `src/h3video/studio/editor.css` 수정

로컬 모델만으로 안 되는 일:

- 여러 장의 GPU에서 영상·음성 생성
- 만들어진 영상의 화질과 소리 확인
- 실제 브라우저에서 편집과 재생 확인
<!-- local-model:end -->
