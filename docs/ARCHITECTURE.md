# minimax-h3-video 소프트웨어 설계

MiniMax-H3(Hailuo 3.0) H100 SGLang 서빙 + 프롬프트→오디오 포함 영상 생성, 장면 체인, 로컬 웹 UI


### 실행과 구성

`shortform/index.html`, `shortform/shorts/__main__.py`, `shortform/shorts/cli.py`, `shortform/src/main.js`, `src/h3video/cli.py`, `pyproject.toml`, `package.json`, `scripts/build-ui.mjs`

### 모듈 연결

| 호출 또는 재노출 모듈 | 참조하는 로컬 모듈 |
|---|---|
| `shortform/shorts/__main__.py` | `shortform/shorts/cli.py` |
| `shortform/shorts/cli.py` | `shortform/shorts/progress.py` |
| `shortform/src/main.js` | `shortform/src/app/caption-style.js`, `shortform/src/render/still-export.js`, `shortform/src/render/cover-export.js`, `shortform/src/style.css`, `src/h3video/studio/prompt-library.js`, `shortform/src/app/recovery.js`, `shortform/src/core/spec.js`, `shortform/src/core/plan.js`, `shortform/src/core/claude.js` |
| `src/h3video/cli.py` | `src/h3video/client.py`, `src/h3video/media_input.py`, `src/h3video/jobs.py` |

### 코드에서 찾을 수 있는 동작

| 구현 위치 | 함수 또는 타입 |
|---|---|
| `shortform/shorts/cli.py` | `InputError`, `input_error`, `load_spec`, `resolve`, `resolve_spec_paths` |
| `shortform/src/main.js` | `saveCurrent`, `refreshLibrary`, `restoreSaved`, `setMessages`, `fmtSize` |
| `src/h3video/cli.py` | `text_width`, `rows`, `quickstart`, `seed_arg`, `fmt_secs` |

### 브라우저 상태

- `shortform/src/main.js`에서 `getItem`, `removeItem`, `setItem` 연산을 사용합니다.

### 변경 검증

프로젝트가 제공하는 명령은 `npm run build`입니다.
관련 검사는 `shortform/tests/e2e/fake-servers.mjs`, `shortform/tests/e2e/run-e2e.mjs`, `shortform/tests/fake_servers.py`, `shortform/tests/parity_cases.json`, `shortform/tests/parity_plan.py`, `shortform/tests/test_cli.py`, `shortform/tests/test_doctor.py`에서 확인할 수 있습니다.

### 요청과 상태 변경

- `shortform/src/main.js` — 처리하는 이벤트는 `error`, `click`, `visibilitychange`, `change`, `input`, `dragenter`, `dragleave`입니다. 상태 접근에는 `localStorage.getItem`, `localStorage.removeItem`, `localStorage.setItem`을 사용합니다.

### 구성요소 간 처리 흐름

- `shortform/shorts/cli.py:33` · `load_spec` → {`input_error`}
- `shortform/shorts/progress.py:97` · `progress` → {`bar`}
- `shortform/src/main.js:1528` · `takeCaptionHandoff` → {`showDropNote`, `startNewJob`, `putCaptions`, `analyze`} / 호출 경계 `localStorage.getItem`, `localStorage.removeItem` / 함수 안에 예외를 받는 처리 경로가 있습니다.
- `shortform/src/main.js:183` · `renderSlots` → {`parseJsonText`, `chipEl`, `files`, `pruneThumbs`} / 함수 안에 예외를 받는 처리 경로가 있습니다.

### 테스트로 고정한 동작

- test_korean_errors (`shortform/tests/test_cli.py`)
- test_same_errors_as_web (`shortform/tests/test_cli.py`)
- test_json_shape_and_key_never_printed (`shortform/tests/test_doctor.py`)
- test_missing_ffmpeg_fails_with_fix_and_exit_1 (`shortform/tests/test_doctor.py`)

검토 기준 커밋은 `a9a94b8b1d06fa61bf4f18e29023221931c343c1`입니다.
