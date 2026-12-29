# Liquid Glass 개발 배포

대상 브랜치는 `dev-liquid-glass`, 검수 주소는 `https://dev-liquid-glass.dolbakggom.com`이다.
운영 프로젝트의 빌드 설정과 `wrangler.toml`은 그대로 둔다. 이 브랜치에서 일반 `wrangler deploy`나 `db:migrate:remote`를 실행하면 운영 환경을 대상으로 할 수 있다. 아래 전용 명령만 사용한다.

| 구분 | 개발 전용 리소스 |
| --- | --- |
| Worker | `portfolio-dev-liquid-glass` |
| D1 | `portfolio-db-dev-liquid-glass` |
| R2 | `portfolio-media-dev-liquid-glass` |
| KV | `portfolio-session-dev-liquid-glass` |

## 배포 전 확인

- Node.js 24에서 `npm ci`, `npm run test:unit`, `npm run build:liquid-glass`, `npm run deploy:liquid-glass -- --dry-run` 순으로 검증한다. 모의 배포에서 DB와 KV의 0으로 채운 ID는 원격 접근이 없는 빌드용 값이다.
- 원격 배포 명령은 `npm run deploy:liquid-glass`다. 현재 브랜치와 빌드가 개발용인지 확인하고 활성 `dolbakggom.com` 영역에서 계정을 찾는다. Cloudflare 인증에는 전용 토큰 또는 로컬에서 승인한 Wrangler 로그인을 사용한다. 토큰과 실제 데이터는 저장소에 넣지 않는다.
- 전용 토큰은 해당 계정의 Workers Scripts, Workers KV Storage, Workers R2 Storage, D1 편집 권한과 `dolbakggom.com` 영역의 Zone 읽기, Workers Routes 편집 권한이 필요하다. 계정 단위 편집 권한은 운영 리소스에도 미칠 수 있다. 신뢰할 수 있는 개발 브랜치만 배포 자격 증명을 사용할 수 있게 제한한다.
- 기존 운영 Worker의 브랜치 프리뷰가 별도로 켜져 있다면 이 브랜치에서 일반 Workers Builds 빌드는 안전을 위해 중단된다. 전용 빌드 명령을 운영 프로젝트에 추가하지 않는다.

## 데이터와 도메인

첫 실행에서 원본 D1에는 공개 작품, 상세 블록, 프로필, 이력과 해당 미디어 메타데이터를 조회하는 SELECT 문만 보낸다. 원본 R2에서는 참조한 파일과 파생 이미지를 읽는다. 개발 버킷에 쓴 뒤 바이트를 대조하고 전용 DB에서 건수와 외래 키를 확인한다. 초기화가 완료되면 이후 배포 시 작품을 다시 복제하지 않는다. 배포 이력이 있는 DB나 소유 여부를 확인할 수 없는 같은 이름의 리소스는 초기화하지 않는다.

도메인은 기존 DNS 레코드와 다른 Worker 연결을 덮어쓰지 않도록 변경 사항을 확인한 뒤 별도로 연결한다. 충돌하면 해당 레코드를 삭제하지 말고 Cloudflare에서 소유자를 확인한다. 최초 TLS 발급이 늦어지면 인증서 상태를 확인한 후 같은 배포를 다시 실행할 수 있다.

검수 사이트는 링크를 아는 누구나 볼 수 있다. 검색 수집과 방문 통계 요청은 차단한다. 관리자는 아래 개발 전용 인증과 CMS 로그인을 모두 거친 후에만 내용을 편집할 수 있다. 세션, 관리자 비밀값, 방문 기록, 미공개 작품은 이전하지 않는다. 배포 검증은 HTTPS, DB 상태, 전체 작품 링크와 상세 조회, 색인 차단 헤더, 미인증 관리자 접근 및 분석 경로 차단을 확인한다.

## 개발 관리자 설정

[개발 관리자](https://dev-liquid-glass.dolbakggom.com/admin)는 운영과 별도인 Access 앱, 비밀번호, 세션 키 및 로그인 횟수 제한을 사용한다. 운영 계정과 개발 계정의 로그인 정보를 공유하지 않는다. 공개 페이지의 검색 수집은 차단되지만 개발 CMS에서 공개로 저장한 작품과 업로드한 미디어는 외부에서 볼 수 있다.

1. 운영과 같은 Zero Trust 팀(`dolbakggom.cloudflareaccess.com`)의 **Access → Applications → Add an application → Self-hosted**에서 `Portfolio Dev Admin` 앱 하나를 만든다. 기존 운영 앱은 변경하지 않는다.
2. 같은 앱에 다음 네 가지 Public hostname을 추가한다. Subdomain은 `dev-liquid-glass`, Domain은 `dolbakggom.com`으로 지정하고 아래 Path를 한 줄씩 추가한다. 경로를 비우면 포트폴리오 전체가 보호되니 주의한다.

   | Path | 대상 |
   | --- | --- |
   | `admin` | 관리자 페이지 |
   | `admin/*` | 관리자 하위 페이지 |
   | `api/admin` | 관리자 API 루트 |
   | `api/admin/*` | 로그인, 조회, 편집 및 업로드 API |

3. **Allow → Include → Emails**에 관리자 본인의 이메일만 지정한다. 기존 로그인 제공자 또는 이메일 일회용 PIN을 사용한다. 세션은 8시간을 권장한다. Bypass 정책은 추가하지 않는다. 저장 후 이 앱의 **Application Audience (AUD) Tag**를 복사한다.
4. [비밀번호 해시 도구](./dev-admin-password.html)를 다운로드해 로컬 브라우저에서 연다. 개발 전용 비밀번호를 16자 이상으로 설정하고 결과로 나온 `pbkdf2:310000:…` 값 전체를 복사한다. 입력한 암호를 따로 보관한다.
5. Cloudflare **Workers & Pages → portfolio-dev-liquid-glass → 설정 → 런타임 변수 및 시크릿 → 프로덕션**에서 다음 두 항목을 모두 **비밀(Secret)** 유형으로 등록하고 **배포**한다. 이 탭은 개발 Worker 자체의 기본 배포에 해당한다. 프리뷰 탭, 일반 텍스트 변수, 빌드 변수, GitHub 시크릿에 저장하지 않는다.

   | Secret | 값 |
   | --- | --- |
   | `DEV_ACCESS_AUD` | 개발용 Access 앱의 AUD 64자리 |
   | `ADMIN_PASSWORD_HASH` | 로컬 도구에서 복사한 해시 전체 |

6. 시크릿 창에서 개발 관리자에 접속해 Access 본인 인증을 거친 뒤 `dev-admin`과 처음 정한 비밀번호로 로그인한다. 관리자 화면과 API가 모두 같은 앱에 포함돼야 한다. 개발용 인증을 완료하기 전에는 관리자 요청을 거부한다. 로그인 제한은 접속 IP별로 1분에 10회다.

첫 배포에서 전용 `SESSION_SECRET`이 없으면 자동 생성한다. 다음 배포는 기존 키와 관리자가 등록한 두 Secret을 보존하고 실제 Worker 버전의 바인딩을 확인한다. 비밀번호를 변경하면서 이전 로그인도 만료하려면 개발 Worker의 `SESSION_SECRET`을 새 무작위 값으로 교체한다. 운영 키를 복사하지 않는다.

### 개발 로그인 동작

배포 환경에서 PBKDF2 31만 회를 실행하면 Worker 상한으로 `DEV-KDF`가 발생했다. 개발 브라우저가 Web Crypto로 기존 설정과 같은 횟수만큼 PBKDF2를 계산하고, Worker에서 받은 일회용 난수와 사용자 이름에 HMAC-SHA-256 서명을 만든다. 개발 사이트의 로그인 폼은 두 요청 모두 `/api/admin/login`으로 보낸다. 기존 탭에서 오류가 계속되면 새로고침해 새 스크립트를 불러온다.

- 서버는 Access 토큰과 요청 출처를 확인하고 난수 발급과 로그인을 각각 IP당 1분 10회로 제한한다. 일회용 요청은 같은 Access 세션에서 90초 이내 한 번만 허용한다. 개발 D1의 `preview_login_challenges`에는 임의 난수와 인증 토큰을 함께 해시한 식별자와 만료 시간만 기록한다. 사용 시 원자적으로 삭제하고 다음 발급 때 만료된 행도 정리한다.
- `ADMIN_PASSWORD_HASH`의 파생 키는 서명 검증에 쓰이는 공유 비밀이다. 이 값이 유출되면 비밀번호를 몰라도 서명을 만들 수 있으므로 즉시 개발 비밀번호와 세션 키를 교체한다. 운영에서는 기존 서버 검증 방식을 유지한다.

개발용 `/api/health`의 `x-portfolio-preview-ready`가 1이면 관리자 설정의 형식과 필수 연결이 갖춰진 상태다. 실제 Access 로그인이나 비밀번호 일치까지 보증하지 않는다. Access 인증 실패는 403으로 거부한다. 개발 앱이 발급한 토큰을 확인한 뒤에만 CMS 설정 오류를 503과 한국어 안내로 표시한다. 오류를 공유할 때 비밀값은 제외한다.

로컬 검증은 `npm run build:liquid-glass` 다음에 `node --test tests/preview/admin.test.ts`를 실행한다. 임시 Worker와 로컬 공개 키 응답을 사용하며 테스트 키는 배포 산출물에 들어가지 않는다.

## GitHub Actions 자동 배포

[저장소 환경 설정](https://github.com/dolbakggom/2026-design-portfolio/settings/environments)에서 `dev-liquid-glass` 환경을 선택하고 배포 브랜치를 같은 이름의 브랜치로 제한한다. 위 권한의 토큰을 환경 시크릿 `LIQUID_GLASS_CF_API_TOKEN`으로 저장한다. 계정 ID는 활성 영역을 통해 확인하므로 별도 설정이 필요 없다.

`.github/workflows/dev-liquid-glass.yml`은 이 저장소의 `dev-liquid-glass` 브랜치에 푸시할 때만 실행된다. 설치, 단위 테스트, 전용 빌드와 모의 배포를 거친 뒤에만 토큰을 전달한다. 처음 푸시할 때 시크릿이 없어 배포가 멈췄다면 시크릿을 추가하고 [Actions](https://github.com/dolbakggom/2026-design-portfolio/actions)에서 해당 실행의 실패 작업을 다시 실행한다. 배포 결과는 마지막 검증 단계에서 확인한다.

## 배포 후 확인

배포 스크립트가 커밋 앞 12자리를 Worker 버전 태그로 기록한다. Cloudflare API에서 실제 트래픽 100%를 받는 버전, 개발 전용 바인딩, 검수 도메인을 확인한 후 공개 경로 검사를 실행한다. GitHub 실행 서버가 Cloudflare 사람 확인 응답(HTTP 403 및 `cf-mitigated: challenge`)을 받으면 API 검증 결과와 경고를 남기고 공개 경로는 일반 브라우저에서 따로 확인한다. 공개 경로의 일반 403과 DB·도메인·버전 불일치는 배포 검증 실패로 처리한다.
