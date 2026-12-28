# Liquid Glass UI 변경 및 검수 기록

## 기준과 재현 방법

- `origin/main`의 `f2bb01649e28d61a0a05af36feed21e10ad1b131`에서 클라우드 전용 `dev-liquid-glass`를 분기했다. Windows iCloud 원본의 동기화 상태, 로컬 이력, 미커밋 파일과 개발 데이터는 확인할 수 없었다. 이 브랜치는 GitHub에 올라온 기준 커밋만 포함한다.
- 저장소에 Figma 프레임 이름은 있으나 링크와 파일 키가 없어 기존 디자인 문서, `public/assets/figma`, 변경 전 렌더링과 공개 페이지를 참조했다. 운영 사이트에는 공개 자료를 읽는 요청만 보냈다.
- 화면 비교에는 로컬 D1·R2를 사용했다. 변경 전후에 같은 공개 작품 7개의 썸네일, 대표 이미지 4개와 프로필 사진, 경력 문구를 배치했다. 소개와 상세 본문 등은 저장소 스타터 콘텐츠를 사용했다. 관리 화면에는 비공개 스타터 항목도 보인다. 로그인과 CRUD용 설정은 로컬에서 별도로 생성했다. 스크린샷용 DB, 업로드 파일, 환경 변수는 Git과 검수 패키지에 포함하지 않았다.
- Node 24와 Bash에서 `npm ci`, `npm run dev`로 실행한다. 로컬 CMS가 필요하면 [README](../README.md)의 Setup을 따라 독립된 `.dev.vars`를 구성하고 `npm run db:migrate:local`을 적용한다. 기존 비밀 설정이나 iCloud 심볼릭 링크는 덮어쓰지 않는다. 운영용 키는 필요하지 않다.
- `npm test`는 단위 테스트, Astro 검사와 빌드, 로컬 Worker 통합 테스트를 순서대로 호출한다. 브라우저 실행 경로는 `CHROME_PATH`를 우선하고 기존 macOS 및 Linux 설치 경로를 확인한다. Windows에서 POSIX 환경변수 지정이 지원되는 Bash 환경을 사용한다.

## 소스와 유지보수

[공식 문서](https://liquidglass.onemorethink.dev/docs)와 [AI 가이드](https://liquidglass.onemorethink.dev/docs/ai), [문서 전체](https://liquidglass.onemorethink.dev/llms-full.txt)를 확인했다. 레지스트리의 [button.json](https://liquidglass.onemorethink.dev/r/button.json)과 [tabs.json](https://liquidglass.onemorethink.dev/r/tabs.json)에서 사용 파일만 복사했다. 원본은 [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass)이며 MIT 고지는 [LICENSE](../src/components/liquid-glass/LICENSE)에 보존했다. 도입 시점에 두 레지스트리의 content와 소스 7개가 모두 일치했다.

| 위치 | 역할 |
| --- | --- |
| `src/components/liquid-glass/` | 공식 engine, dom-snapshot, glass-adapt, glass-surface, glass-layer, glass-button, glass-lens |
| `src/components/glass/Navigation.tsx` | GlassLayer와 실제 링크 4개, 현재 경로 표시, 섹션별 유리 색조 |
| `src/components/glass/WorkFilter.tsx` | GlassLayer와 GlassLens, 기존 키보드 이동 규칙, 서버에서 제공한 그리드와 결과 안내 |
| `src/components/glass/useGlassReady.ts` | 초기 위치와 로더 전환 이후에 굴절 시작, 강제 색상에서 기본 조작 화면 유지 |
| `src/components/glass/PublicAction.tsx` | GlassButton의 링크·버튼 호스트, 전체 링크 내부의 비대화형 GlassLayer |
| `src/components/glass/AdminAction.tsx` | 입력을 방해하지 않도록 당김을 끈 Hybrid 버튼 |
| `src/styles/glass.css` | 토큰, 재질의 기본 표현, 키보드 포커스, 강제 색상과 안전 영역 |
| `src/env.d.ts` | Worker의 Element 정의와 DOM ChildNode가 겹치는 before와 after의 브라우저 오버로드 |

공식 가이드가 지정하는 shadcn CLI는 4.24.1이다. 이 프로젝트에서는 수동 복사 방식을 택했다. `@ui-sdk/core`와 `@ui-sdk/react`는 두 레지스트리에서 지정한 `0.1.0-beta.13`으로 고정했다. 공개 링크와 탭의 기존 의미, 포커스, SSR을 그대로 유지하기 위해 GlassTabBar와 GlassTabs의 완성형 마크업 대신 그 안에서 사용하는 공식 레이어 및 렌즈를 연결했다. 버튼의 유틸리티 스타일은 프로젝트 범위의 CSS로 제공한다. Tailwind의 전역 초기화나 별도 빌드 설정은 추가하지 않았다.

업데이트할 때는 레지스트리와 라이선스를 같이 비교하고 버전이 맞는 파일 묶음을 교체한다. 셰이더와 DOM 캡처 구현은 원본으로 유지한다. 시각 조정은 Wrapper와 `glass.css`에서 한다. 새 버튼에 중복 링크가 생기지 않도록 하고, 접혀 있는 화면이나 전환용 복제본은 샘플링과 포커스 대상에서 제외한다. 입력란은 기본 HTML, 경력 강조와 도트, 고정 툴바, 알림은 CSS 블러, 이탈과 삭제 확인은 브라우저 기본 대화상자를 사용한다.

## 검수 범위

1. 공개 페이지에서 검은 로더, 로고와 타이핑, 첫 About 진입 잠금, 연속 휠, 역방향, 터치, PageUp·PageDown, 단계별 경력, WORK 진입과 대표 작품, 한 화면 겹침, 갤러리 자유 스크롤을 확인했다. 섹션 링크는 방문 기록을 추가하고 스크롤은 현재 주소를 교체한다. 직접 `/work`에 들어가면 기존 코드와 같이 갤러리부터 표시된다.
2. 경력의 첫 항목과 마지막 항목의 위치를 명시하고, 두 인접 항목의 실제 중심 사이를 보간했다. 321×568에서 긴 한영 제목을 넣었을 때 두 끝점의 중심 오차는 반올림해 0px이었다. 390×844와 844×390 사이 회전에서 툴바와 뷰포트 변경 이벤트가 겹쳐도 같은 대표 작품으로 돌아오는지 확인했다.
3. 카테고리 필터, 빈 결과, 키보드 탭 이동, 이미지 요청 실패 시 대체 화면, 목록 복귀, 이전과 다음 프로젝트, 오류 응답을 확인했다. 320×568의 빈 결과 높이는 650px이었다. 필터 해제로 작품 7개가 복원됐다.
4. CMS에서 로그인, 새로고침 후 세션, 로그아웃, 프로필 저장, 이력 추가·삭제, 작품 CRUD와 순서 저장·복원, 카테고리, Featured, 업로드, 미저장 미리보기, 분할선 이동, 고정 툴바, 모바일 입력과 메뉴의 Tab·Esc 복귀를 확인했다. 한글 조합은 Chromium의 IME 조합 이벤트로 재현하고 Ctrl+B와 블록 순서 변경 후 저장·재진입까지 확인했다.
5. 한 작품에 제목·문단·인용·이미지·갤러리·구분선·웹사이트·코드를 넣어 로컬 저장 후 미리보기와 공개 DOM의 8개 유형 및 순서를 비교했다. 공개 본문에서 1440px와 320px 모두 제목 추가 여백 48px, 설정한 문단 간격 28px, 가로 넘침 0px을 확인했다. 현재 스키마에 독립 영상 블록은 없다. `role` 저장 키와 Tools 표시는 유지했다.
6. 데스크톱 2560×1440, 1920×1080, 1440×900, 1280×800, 태블릿 1180×820, 1024×768, 768×1024, 모바일 430×932, 390×844, 375×812, 360×800, 320×568에서 About·Career·Gallery의 문서 가로 넘침이 없었다. 첫 경력 중심 및 갤러리 상단 오차는 각각 1px 이내였다.
7. Chromium, Firefox, Playwright WebKit에서 필터, 뒤로·앞으로 이동, 새로고침, 상세 링크와 동작 줄이기를 확인했다. Linux WebKit의 WebGL 활성 실행은 터치 입력에서 시간 초과가 발생했다. WebGL2를 끈 경로에서 위 시나리오를 통과했다. Chromium은 WebGL2 활성과 비활성, 강제 색상까지 확인했다.

## 렌더링과 성능

Chromium의 SwiftShader에서 1440×900 DPR 1과 390×844 DPR 3 모두 DOM 캔버스 9개가 WebGL2 컨텍스트 하나를 공유했다. 갤러리 카드에 개별 캔버스를 넣지 않았다. 두 경우 모두 유휴 1.2초간 WebGL drawArrays 호출 수가 증가하지 않았다. 필터 렌즈의 이동을 확인하고 컨텍스트 손실을 강제했을 때 준비 상태가 0개로 해제됐다. 기본 링크와 필터로 작품 7개를 다시 표시했다. 공식 코드의 관찰자 정리와 공유 엔진의 뷰 해제 경로도 검토했다. 장시간 GPU 메모리 사용량은 측정하지 않았다.

성능은 같은 로컬 Worker, 동일한 콘텐츠와 Pretendard 1.3.9 서브셋, 1440×900 Chromium에서 각 3회 측정한 중앙값이다. 클라우드 브라우저의 인증서 오류가 있어 검수 도구에서만 기존 CDN 요청에 동일한 폰트 파일을 제공했다. `/work`에서 UI/UX 탭 선택 후 1.2초 동안 900px 위로 스크롤하며 requestAnimationFrame을 집계했다. 상호작용 시간은 이번 입력의 Event Timing 최대 지연이다. 실제 사용자의 INP는 측정하지 않았다.

| 항목 | 기준 버전 | 변경 후 |
| --- | ---: | ---: |
| LCP | 1,956ms | 1,288ms |
| CLS | 0 | 0.0122 |
| 필터 입력 지연 | 24ms | 288ms |
| 스크롤 프레임 | 9.3fps | 3.0fps |
| 해당 경로에서 받은 JS의 디코딩 크기 | 155,663 B | 572,581 B |
| 전체 빌드의 JS 파일별 gzip 크기 합계 | 287,100 B | 362,666 B |

경로별 수치는 실제 전송량과 다르다. React 런타임과 공식 엔진을 공개 페이지에도 불러오면서 JS 비용이 늘었다. 첫 줄 썸네일을 우선 요청하고 초기 정렬이 끝난 뒤 유리 효과를 시작했다. 위 환경에서 LCP와 CLS 중앙값은 목표 안에 들었다. 소프트웨어 렌더링에서 필터 응답과 스크롤 프레임은 목표에 미달한다. 실제 GPU 성능, 실제 iOS Safari·가상 키보드·OS 한글 입력기, 모든 이미지의 픽셀별 대비, 실사용 웹 지표와 운영 Access·캐시 무효화·미디어 변환은 별도 확인이 필요하다.

## 검토 자료

저장소 외부의 비교 자료는 `index.html`과 `before/`, `after/`로 구성했다. 데스크톱 1440×900과 모바일 390×844의 11개 장면을 동일한 크기로 비교할 수 있다. 화면을 클릭하면 PNG 원본이 열린다. 촬영 시 인트로의 깜박임은 녹색 점이 켜진 프레임을 선택했고 변경 후 CMS에서는 개발 전용 도구 바를 숨겼다. 운영 데이터나 배포 설정을 변경하는 명령은 실행하지 않았다.

## 최종 회귀 결과

변경 전에는 Linux의 Chrome 경로만 교정한 테스트 복사본에서 단위 97개와 통합 17개가 통과했다. 변경 후에는 저장소의 `npm test`에서 단위 97개와 통합 19개가 전부 통과했다. Astro 검사는 오류 0건, 경고 0건, 힌트 1건이며 Workers 빌드가 완료됐다. 힌트는 공식 `dom-snapshot.ts`의 WebKit 호환용 `webkitMaskImage` 참조로, 소스 일치를 위해 유지했다. 테스트는 실제 섹션 도착, 회전 후 같은 대표 작품, 방문 기록, 모바일 메뉴와 로그아웃, 동작 줄이기와 강제 색상에서의 필터 동작까지 확인한다.
