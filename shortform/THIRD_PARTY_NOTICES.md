# 제3자 소프트웨어 고지

숏폼 제작 웹 화면(빌드 결과 `dist/`, 허브 경로 `/shorts/`)에는 아래 오픈소스가 함께 묶여 배포됩니다.
CLI(`shorts/`)는 파이썬 표준 라이브러리만 쓰고, 영상 합성에는 사용자가 설치한 `ffmpeg` 실행 파일을 부릅니다(배포에 포함하지 않음).

| 구성 요소 | 버전 | 라이선스 | 쓰는 곳 | 소스 |
|---|---|---|---|---|
| mediabunny | 1.61.3 | MPL-2.0 | 영상 읽기(디먹싱)·디코딩·MP4/WebM 쓰기(WebCodecs) | https://github.com/Vanilagy/mediabunny |
| @mediabunny/aac-encoder | 1.61.3 | MPL-2.0 (패키지) + 안에 든 FFmpeg libavcodec 은 LGPL-2.1 이상 | 브라우저에 AAC 인코더가 없을 때(리눅스 크롬 등) AAC 소리 인코딩 | https://github.com/Vanilagy/mediabunny/tree/main/packages/aac-encoder |
| FFmpeg (libavcodec AAC 인코더, WASM 빌드) | aac-encoder 에 포함 | LGPL-2.1-or-later | 위 aac-encoder 내부 | https://ffmpeg.org/ · https://github.com/FFmpeg/FFmpeg |
| sfx-kit | 커밋 92780e7 | CC0-1.0 | 효과음 mp3 | https://github.com/wyzowl/sfx-kit |
| uisfx (arcade 묶음의 소리) | 0.4.0 | 소리 CC0-1.0, 코드 MIT(코드는 쓰지 않음) | 효과음 mp3 | https://www.npmjs.com/package/uisfx |
| FableCut 소리 구간 계산(`silence.js`·`ducking.js` 일부) | 76a514d | MIT | 숏츠 편집실의 말 없는 구간 빼기(`src/remix/quiet.js`) | https://github.com/ronak-create/FableCut |
| GL Transitions 효과 12개 | 938f483 | MIT(효과 파일마다 표기 확인) | 숏폼의 장면 전환(`src/render/transitions-data.js`). 만든 사람: gre, Gaëtan Renaudeau, rectalogic, Fernando Kuteken, Gunnar Roth | https://github.com/gl-transitions/gl-transitions |

## 고지 사항

`/video-maker/#media-convert`의 파일 형식 변환도 위의 mediabunny와 @mediabunny/aac-encoder를 쓴다.
영상 작업실에서는 두 패키지를 숏츠 편집실과 같은 `studio/remix-bundle.js`에 묶는다.
‘지원 범위와 오픈 소스’에 패키지 원본과 빌드 방법, MPL-2.0과 LGPL-2.1 전문이 있다.

- **MPL-2.0 (mediabunny, @mediabunny/aac-encoder)**: 파일 단위 약한 카피레프트입니다. 이 저장소는 두 패키지의 파일을 고치지 않고
  npm 패키지 그대로 번들합니다. 원본 소스와 라이선스 전문은 위 저장소와 `node_modules/mediabunny/LICENSE`,
  `node_modules/@mediabunny/aac-encoder/LICENSE` 에 있습니다(https://mozilla.org/MPL/2.0/).
- **LGPL-2.1+ (FFmpeg libavcodec)**: `@mediabunny/aac-encoder` 는 FFmpeg 의 AAC 인코더를 WebAssembly 로 빌드해 담고 있습니다.
  이 부분은 LGPL 이며, 웹 화면은 그 모듈을 따로 떨어진 파일(`assets/mediabunny-aac-encoder-*.js`)로 두고
  브라우저에 AAC 인코더가 없을 때만 동적으로 불러옵니다. 사용자는 이 파일을 같은 인터페이스의 다른 빌드로 바꿔 끼울 수 있습니다.
  FFmpeg 소스와 빌드 방법은 aac-encoder 의 README("Building") 와 https://ffmpeg.org/download.html 에 있습니다.
- 다른 런타임 의존성은 없습니다. 개발용 도구(vite, playwright-core)는 배포물에 들어가지 않습니다.

## FableCut 라이선스 전문

```text
MIT License

Copyright (c) 2026 ronak-create

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## GL Transitions 라이선스 전문

```text
MIT License

Copyright (c) 2017-present gl-transitions contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Note: Individual transitions in the transitions/ directory may have their own
license specified in their file header comments. When no license is specified,
the transition is covered by this MIT license.
```
