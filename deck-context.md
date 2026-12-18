# CJ Smart Store Planner — Enterprise Architect review (slide deck text, for pue context)

## Slide 1 (cover)
CJ Express Group
AI CoE · CJ Smart Store Planner
CJ Smart Store Planner · AI CoE × Architect review
Enterprise Architect review
The architecture, and our answers to the questions the panel asks.
สถาปัตยกรรมของระบบ และคำตอบที่เตรียมไว้ล่วงหน้าสำหรับคำถามของคณะกรรมการ
Version 1.0 · 26 November 2026 · the full text: SPEC.md and docs/system/site-planner-system.html
Speaker notes:
เปิดด้วยสถานะ: สร้างครบ Phase 0–7 บน branch refactor/hexagonal-gke แล้ว ยังไม่ deploy ขึ้น GKE
ส่วนแรก 8 หน้าคือภาพสถาปัตยกรรมตามแบบของชุดรีวิว procurement ส่วนที่สองคือคำตอบของคำถามที่คณะกรรมการถามในการรีวิว Fraud Agent
คำตอบทุกข้อมีบรรทัดโค้ดอ้างอิง (file:line) และข้อตัดสินด้านสถาปัตยกรรมทุกข้อใช้แบบของ hr-pms ซึ่งรันบนแพลตฟอร์มเดียวกัน

## Slide 2 (platform)
CJ Smart Store Planner · Enterprise Architect review
The system in one slide
What it is
| Part | What people do there
| Site plan workspace | lock a land parcel, draw the store, buildings and parking, run the setback checks
| Overrides | ask a second person to approve a failing rule, bound to that revision
| Export | PDF and PNG of the approved drawing, made in the browser
| Administration | users, CSV import, role requests, the quarterly access review
| Background work | notifications, re-checks, application snapshots
Its shape
One server: Node 22, Express 4, hexagonal: rules in src/, I/O in adapters/
One web container: nginx and 32 classic browser scripts, in Thai
One PostgreSQL schema: site_planner, 14 tables
Background work: a worker thread in the server pod
No file store: snapshots are rows in the database
Sign-in through SRE's oauth2-proxy with Entra ID
No AI, and no live link to another CJ system
99
API operations
14
tables
3
roles
5
migrations
816
automated tests
Speaker notes:
ระบบนี้เป็นเว็บแอปให้พนักงานวางผังสาขาวาดและตรวจผังสาขาใหม่ ไม่มี AI และไม่มีระบบ CJ อื่นส่งข้อมูลเข้า
ตัวเลข: 99 operations ใน docs/api/openapi.json, 14 ตารางใน schema site_planner (migrations 001–005), 816 tests ใน make test และยังมี QA อีก 10,000 กรณีใน make qa
ถ้าถูกถามว่าทำไมไม่ใช้ React: ข้อกำหนดใน SPEC คือคง stack ที่เล็กที่สุด เก็บ 32 สคริปต์เดิมไว้

## Slide 3 (context)
CJ Smart Store Planner · Enterprise Architect review
Context: who uses it, and what it reaches
[Diagram: Context diagram: CJ store-planning staff reach the system through SRE's Istio gateway and oauth2-proxy on Google Cloud; the system uses Vault, the log platform and Cloud SQL, and calls Microsoft Entra ID for keys, Google Maps Platform, Longdo WMS and an SMTP relay]
ผู้ใช้คือพนักงาน CJ เท่านั้น ระบบเชื่อมออกแค่ Entra ID, Google Maps, Longdo และ SMTP ไม่มีระบบ CJ อื่นส่งข้อมูลเข้า
Speaker notes:
เส้นทึบคือการเรียกผ่านเครือข่าย เส้นประคือเบราว์เซอร์โหลดแผนที่และ Places ของ Google เอง
ทุกอย่างในกรอบ Google Cloud เป็นของแพลตฟอร์ม SRE: gateway, Vault, log platform, Cloud SQL
ถ้าถูกถามว่าเชื่อม SAP หรือระบบอื่นไหม: ไม่เชื่อม พนักงานวาดผังเอง

## Slide 4 (containers)
CJ Smart Store Planner · Enterprise Architect review
Containers
[Diagram: Containers: browser to Istio gateway to the nginx web container, which forwards /api with the proxy secret to the Node 22 server; a PreSync migrate job runs first; the server uses Cloud SQL and pinned egress; secrets come from Vault External Secrets]
• Only the web container takes the gateway's traffic; the server checks the proxy secret, then the id_token
• The worker is a thread of the server pod (PROCESS_ROLE=both): two GitOps releases
• A standalone PreSync job migrates the database first; the owner password never reaches the app pods
Speaker notes:
ตามข้อตัดสินใน SPEC.md: 2 GitOps releases (site-planner-server กับ site-planner-web) และ migration เป็น standalone PreSync Job เพราะ databaseMigrationJob ของ chart ใช้ envFrom เดียวกับเซิร์ฟเวอร์ (เห็นใน hr-pms)
server เชื่อม Cloud SQL ด้วย role site_planner_app ใช้ connection สูงสุด 39 จาก 50
ทางออกนอกระบบถูกจำกัดไว้: Google Maps, Longdo WMS, Entra JWKS, SMTP relay

## Slide 5 (topology)
CJ Smart Store Planner · Enterprise Architect review
Runtime and trust boundaries
[Diagram: GKE runtime: staff browser through SRE Istio and oauth2-proxy to site-planner-web nginx, which gates protected pages with X-Accel-Redirect and forwards /api with X-SP-Proxy-Secret to the hexagonal site-planner-server, backed by Cloud SQL and pinned outbound egress]
1. Browser → Istio + oauth2-proxy (SRE)
ลงชื่อเข้าใช้ด้วย Entra ID ที่ขอบเครือข่าย ส่งต่อเฉพาะไปที่ web:80
2. nginx web :8080
nginx เท่านั้นที่ถือ X-SP-Proxy-Secret หน้า HTML ที่ต้องล็อกอินอยู่นอก root และส่งผ่าน X-Accel-Redirect
3. server :3000
ตรวจ secret → CSRF → ตัวตน (JWKS) → จำกัดอัตรา ก่อนอ่าน body ของคำขอ
4. Cloud SQL and pinned egress
ออกนอกระบบได้เฉพาะ Google Maps, Longdo WMS, Entra JWKS และ SMTP
Speaker notes:
ภาพนี้คือ Figure 1 ของหน้า service-architecture.html (รายละเอียดเท่ากับ docs/architecture/runtime.html)
เส้นสีเขียว = HTTPS เข้าและออก, เส้นแดง = เส้นทาง API ที่ผ่านการยืนยันตัวตน, เส้นประ = SQL และ worker
จุดที่คณะกรรมการมักถาม: ยิงตรงเข้า server ได้ไหม? ไม่ได้ ถ้าไม่มี X-SP-Proxy-Secret จะได้ 404 และแม้ผ่าน proxy มา server ก็ยังตรวจลายเซ็น id_token เอง

## Slide 6 (code)
CJ Smart Store Planner · Enterprise Architect review
The code: hexagonal, imports point inward
[Diagram: Code structure: main.js and router/app.js form the composition root; router, middleware and routes stay thin and use src/, the pure rules; adapters implement the outside systems; app/shared/plan-checks.js holds the setback checks for browser and server]
• src/ imports no pg, fs, zlib, express or fetch; tsc and ESLint check it
• One set of setback checks, app/shared/plan-checks.js, in the browser and the server
• Known gap: five modules besides main.js still build an adapter (tasks/deviations.md)
Speaker notes:
โครงสร้างแบบ hexagonal: กฎทางธุรกิจอยู่ใน src/ เป็นฟังก์ชันล้วน ไม่มี I/O ส่วนการต่อฐานข้อมูลและระบบภายนอกอยู่ใน adapters/
จุดที่ต้องพูดตรง ๆ: ข้อกำหนดบอกว่า main.js เป็นไฟล์เดียวที่สร้าง adapter แต่ตอนนี้ยังมีอีก 5 โมดูลที่สร้างเอง บันทึกไว้ใน tasks/deviations.md และรอเจ้าของตัดสินว่าจะย้ายเข้า main.js หรือเขียนข้อยกเว้นใน SPEC

## Slide 7 (data)
CJ Smart Store Planner · Enterprise Architect review
Data: one database, one schema
Cloud SQL PostgreSQL 16, schema site_planner, 14 tables, and two database roles
Plans
site_plans, site_plan_versions (the latest 20 kept), compliance_overrides
Users and access
app_users, role_grant_requests, access_reviews, access_review_items
Work
background_jobs, worker_heartbeats, notifications
Records
audit_logs (insert only), app_snapshots, snapshot_blob_chunks (1 MiB each)
Content
manual_entries: the staff manual
Two roles
site_planner_owner runs the migrations; site_planner_app reads and writes, CONNECTION LIMIT 50
• Migrations 001–005 only add, except 004, which adds a CHECK
• Kept: finished jobs 30 days, read notifications 90 days, snapshots 30 days (at least 3)
• audit_logs: UPDATE, DELETE and TRUNCATE revoked; kept at least 1 year
Speaker notes:
ฐานข้อมูลเดียว schema เดียว 14 ตาราง จัดเป็น 5 กลุ่ม ไม่มีไฟล์เก็บนอกฐานข้อมูล snapshot เก็บเป็นก้อนละ 1 MiB ในตาราง
role ที่สร้างตารางได้ (owner) ใช้เฉพาะตอน migrate ส่วนแอปใช้ role app ซึ่งกับ audit_logs ทำได้แค่ SELECT และ INSERT
migration 004 ตั้งบัญชีที่ถูกระงับให้เป็น planner แล้วเพิ่ม CHECK จึงย้อนกลับไปใช้ image ที่เก่ากว่า Phase 3 บน production ไม่ได้

## Slide 8 (capacity)
CJ Smart Store Planner · Enterprise Architect review
Capacity and quality today
| Item | Today
| Users | CJ store-planning staff in 3 roles; the head count comes from the business owner
| Data | plan JSON up to 2 MiB and 1,000 objects; 100 plans per owner; the latest 20 versions; a snapshot up to 1 GiB
| Replicas | web and server 2 each (HPA to 4 and 3); database peak 39 of 50 connections
| Environments | local (make run), dev (UAT), production
| Recovery | Cloud SQL daily backups and point-in-time recovery (SRE); application snapshots for 30 days, at least 3 kept; a production restore runs as a job
| Observability | NDJSON logs to SRE's log platform; /api/health/live and /api/health/ready probes
| Quality | 816 automated tests, 10,000 QA cases, ESLint and tsc on src/
Speaker notes:
ขีดจำกัดข้อมูลมาจาก SPEC.md (แผนผังละไม่เกิน 2 MiB, 1,000 วัตถุ, เจ้าของละ 100 แผนผัง, เก็บ 20 รุ่นล่าสุด) และ snapshot ไม่เกิน 1 GiB
จำนวน replica เป็นค่ามาตรฐานของ SRE peak connection 39 = 3 pod × (10 + 3) ไม่เกินเพดาน 50 ของ role แอป
จำนวนผู้ใช้ยังรอเจ้าของธุรกิจ ไม่ใช่ข้อตัดสินด้านสถาปัตยกรรม

## Slide 9 (delivery)
CJ Smart Store Planner · Enterprise Architect review
Delivery: from a change to production
[Diagram: Delivery: a merge request runs lint, unit tests and e2e-qa; the owner merges to main, which runs the Sonar scan and builds three images tagged dev-sha; GitOps dev values update automatically and ArgoCD syncs dev; production is a manual retag of the same images, then GitOps prod values and ArgoCD; rollback sets the previous tag]
• Every merge request: lint, unit tests and the 10,000-case QA run in CI
• main builds the 3 images once (tag dev-<sha>) and deploys dev through GitOps and ArgoCD
• Production is a manual retag of the same images; a rollback sets the previous tag
Speaker notes:
CI มี 5 stage: quality-gate, build-and-push, update-gitops dev, prod-retag, update-gitops prod
dev อัปเดตเองเมื่อ merge เข้า main ส่วน production ต้องมีคนกด retag ใช้ image เดิมไม่ build ใหม่
ทุกครั้งที่ ArgoCD sync จะรัน PreSync migrate job ก่อน แล้วจึงขึ้น pod ใหม่ ย้อนกลับได้ด้วยการตั้ง tag เดิม เพราะ SQL migration เพิ่มอย่างเดียว (ยกเว้น 004)

## Slide 10 (questions)
CJ Smart Store Planner · Enterprise Architect review · part 2
Questions we expect, answered for our system
คำถามจากการรีวิว Fraud Agent จัดเป็น 8 กลุ่ม แต่ละหน้าตอบด้วยระบบของเรา พร้อมบรรทัดโค้ดที่ยืนยันคำตอบ
1. Scope and users
5. Storage
2. Input and other systems
6. Workers and retries
3. Sign-in
7. Logs, audit and admins
4. Platform
8. Cyber Security and DPO
Paths in the answers: server/ = app/site-planner-server/ · web/ = app/site-planner-web/ · db/ = app/db/
Speaker notes:
ในการรีวิว Fraud Agent คณะกรรมการถามเกือบ 2 ชั่วโมง คำถามส่วนใหญ่อยู่ใน 8 กลุ่มนี้
คำถามเฉพาะของ Fraud Agent (template เอกสาร ใบแจ้งความ บริบทแชท) ไม่มีในระบบเรา จึงไม่ได้ใส่

## Slide 11 (q1)
CJ Smart Store Planner · Q1 · Scope and users
Who uses the system, and who is the admin?
CJ staff only, in three roles: Planner, Staff Admin, Maintainer
ไม่มีลูกค้า ไม่มีแอปมือถือ บทบาทถูกบังคับด้วย CHECK ในฐานข้อมูล
db/migrations/001_initial_schema.sql:20
A Planner lists only their own plans; Staff Admin and above list all
แยกขอบเขตข้อมูลตามเจ้าของแผนผัง
server/routes/plans.js:49
Only Staff Admin and Maintainer reach user administration
หน้าจัดการผู้ใช้ปิดสำหรับ Planner
server/routes/admin-users.js:43
An outside guest account (#EXT#) that is not registered is refused
บัญชี guest จากองค์กรอื่นเข้าระบบเองไม่ได้
server/routes/auth.js:347
The user head count is not stated yet
รอเจ้าของธุรกิจระบุจำนวนผู้ใช้
TBD — Business owner
Speaker notes:
คำตอบสั้น: ผู้ใช้คือพนักงาน CJ เท่านั้น 3 บทบาท แอดมินมี 2 ระดับคือ Staff Admin และ Maintainer
ถ้าถูกถามว่า Maintainer ต่างจาก Staff Admin อย่างไร: Maintainer เป็นผู้อนุมัติคำขอสิทธิ์ระดับสูง (ดู Q7) และต้องมี Maintainer ที่ active อย่างน้อย 1 คนเสมอ
ถ้าถูกถามเรื่องจำนวนผู้ใช้: ยังไม่มีตัวเลข รอเจ้าของธุรกิจ

## Slide 12 (q2)
CJ Smart Store Planner · Q2 · Input and other systems
Where does the input come from? Any other system?
Staff draw the plan in the browser; a save checks the version and answers 409 on a conflict
บันทึกแบบ optimistic lock กันการเขียนทับกัน
server/routes/plans.js:218
Admins add users one by one or by CSV; production creates no account on first sign-in (AUTH_AUTO_PROVISION=0, as in hr-pms)
ไม่มีระบบ HR ส่งรายชื่อเข้ามา และไม่มีการสร้างบัญชีอัตโนมัติบน production
server/routes/admin-users.js:443
server/routes/admin-users.js:442
SPEC.md · Decision 3
Map data is read-only: Static Maps gets centre, zoom and size; Longdo WMS gets a bounding box
ส่งออกไปเพียงพิกัดกลาง ระดับซูม และกรอบพื้นที่ ไม่ส่งรูปแบบแผนผัง
server/routes/maps.js:449
server/routes/parcels.js:58
The browser sends typed place text to Google Places and the Geocoder
ข้อความค้นหาสถานที่ไปที่ Google โดยตรงจากเบราว์เซอร์
web/public/js/map.js:61
web/public/js/map.js:118
Open point: may expansion locations go to Google?
ยังไม่ตัดสินและยังไม่ยอมรับ รอ Data Governance
TBD — Data Gov (DPIA R7)
Speaker notes:
คำตอบสั้น: input มาจากพนักงานวาดเองบนเบราว์เซอร์ ไม่มีระบบ CJ อื่นส่งข้อมูลเข้ามา แหล่งภายนอกมีแค่แผนที่ ซึ่งอ่านอย่างเดียว
จุดที่ต้องพูดตรง ๆ: พิกัดกลางของ Static Map คือที่ตั้งของแผนผัง จึงเท่ากับตำแหน่งสาขาที่วางแผนไปถึง Google ข้อนี้ยังเป็นคำถามเปิดของ Data Governance ยังไม่ได้ยอมรับ
ถ้าถูกถามว่าแก้แผนผังพร้อมกันสองคนเกิดอะไร: คนที่บันทึกทีหลังได้ 409 และต้องโหลดรุ่นล่าสุดก่อน

## Slide 13 (q3)
CJ Smart Store Planner · Q3 · Sign-in
Which OAuth flow, and where is the token exchanged?
The SRE oauth2-proxy signs the user in with Entra ID and passes Authorization: Bearer <id_token> (--set-authorization-header=true, as for hr-pms)
การแลก code เป็น token เกิดที่ oauth2-proxy ไม่ใช่ในแอป SRE เปิด flag นี้ก่อน go-live
SPEC.md · Decision 4
The server still verifies the RS256 id_token against the Entra JWKS
แม้ผ่าน proxy มาแล้ว แอปก็ยังตรวจลายเซ็นของ token เอง
server/adapters/identity/entra-oidc.js:118
In proxy mode the app holds no Entra client secret; only sso mode needs one
ความลับของ Entra อยู่ที่ oauth2-proxy ของ SRE เท่านั้น
server/src/config-rules.js:224
Without X-SP-Proxy-Secret, every route except the probes answers 404
ยิงตรงเข้า server โดยไม่ผ่าน nginx จะเห็นเป็น 404
server/middleware/proxy-identity.js:42
Sign-out returns the oauth2-proxy sign-out URL
โหมด proxy ไม่มี cookie ของแอปให้ลบ
server/routes/auth.js:177
Speaker notes:
คำตอบสั้น: flow ของ OAuth (authorization code กับ Entra ID) ทำที่ oauth2-proxy ของแพลตฟอร์ม SRE แอปไม่ได้แลก code เอง แอปได้รับ id_token มาใน header แล้วตรวจลายเซ็น RS256 กับ JWKS ของ Entra อีกชั้น
ตัดสินแล้วเหมือน hr-pms: oauth2-proxy ส่ง id_token เป็น Bearer header และไม่เชื่อ header อีเมลอย่างเดียว ข้อควรรู้: แอป procurement บน prod ยังไม่ได้รับ id_token (ณ 19 พ.ย. 2026) จึงเป็นเงื่อนไขที่ SRE ต้องเปิดก่อน go-live ของเรา
ถ้าถูกถามว่า guest จากภายนอกเข้าได้ไหม: ไม่ได้ ถ้าไม่ได้ลงทะเบียนไว้ (ดู Q1)

## Slide 14 (q4)
CJ Smart Store Planner · Q4 · Platform
Which namespace, accounts and secrets?
GKE namespace ai-coe, deployed through SRE GitOps and ArgoCD
โดเมน site-planner.cjexpress.info เหมือน hr-pms.cjexpress.info ใช้ chart, gateway และ oauth2-proxy ของ SRE
docs/DEPLOY_GKE.md:1
Three images: web (nginx, uid 1001, read-only root), server, and migrate
image migrate รันเฉพาะงาน PreSync ก่อน deploy
tasks/todo.md:100
Two database roles: site_planner_owner only in the PreSync job; site_planner_app at run time, CONNECTION LIMIT 50
แอปขณะทำงานสร้างหรือแก้โครงสร้างตารางไม่ได้
db/roles/provision_roles.sql:22
Secrets come only from Vault ExternalSecrets, never from Git or an image
ai-vault เก็บคีย์ของแอปและ Maps · sre-vault เก็บรหัส DB และ oauth2-proxy
docs/ENV_VAULT.md
Cloud SQL login comes from the SRE secret (DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD), as for hr-pms; no sidecar, no Workload Identity
แอปไม่เรียก Google Cloud API จึงไม่ต้องผูก service account เพิ่ม
server/src/config-rules.js:188
SPEC.md · Decision 5
Speaker notes:
คำตอบสั้น: ใช้ namespace ai-coe ร่วมกับโปรเจกต์อื่นของ AI CoE บนแพลตฟอร์มของ SRE
จุดแข็ง: แยก role ฐานข้อมูล ตัวที่สร้างตารางได้ (owner) ใช้แค่ตอน migrate ตัวที่แอปใช้ (app) ทำได้แค่อ่านเขียนข้อมูล และกับ audit_logs ทำได้แค่ SELECT, INSERT
ถ้าถูกถามเรื่อง service account / Workload Identity: ระบบเราไม่ใช้ GCS หรือ BigQuery จึงไม่ต้องผูกสิทธิ์ Google Cloud เพิ่ม ส่วน Cloud SQL ใช้ secret ของ SRE ชื่อตัวแปรเดียวกับ hr-pms (DB_HOST, DB_USERNAME, DB_PASSWORD) และ migration รันเป็น PreSync Job แยกพร้อม secret ของ owner

## Slide 15 (q5)
CJ Smart Store Planner · Q5 · Storage
Where are files stored, and is it fast enough?
No object storage: plans, jobs and snapshots are rows in Cloud SQL PostgreSQL 16
ไม่มี GCS ไม่ต้องตั้ง bucket หรือสิทธิ์ storage
SPEC.md §4
Each plan keeps its latest 20 versions
รุ่นที่เก่ากว่านั้นถูกตัดออก ขนาดข้อมูลจึงไม่โตไม่สิ้นสุด
server/src/plans.js:19
Snapshots are 1 MiB BYTEA chunks, capped at 1 GiB and 100:1; plan rows are read 10 at a time
อ่านทีละน้อยเพื่อไม่ให้หน่วยความจำของ pod ล้น
server/src/snapshots.js:14
server/src/snapshots.js:27
Snapshots are kept 30 days, and at least 3 always stay
ใช้กู้คืนระบบ ไม่ใช่ที่เก็บไฟล์ของผู้ใช้
server/src/snapshots.js:12
PDF and PNG are made in the browser; the server only serves the map image with its own key
ไม่มีไฟล์ export เก็บบนเซิร์ฟเวอร์
server/routes/maps.js:4
Speaker notes:
คำตอบสั้น: ไม่มีการวางไฟล์บน storage ภายนอก ทุกอย่างเป็นแถวใน PostgreSQL ไฟล์ PDF/PNG สร้างฝั่งเบราว์เซอร์ด้วย jsPDF และไม่ถูกเก็บที่เซิร์ฟเวอร์
เรื่องความเร็ว: snapshot อ่านเป็นชุดเล็ก (แผนผังทีละ 10 แถว) และเก็บเป็นก้อนละ 1 MiB จึงไม่ดึงทั้งก้อนเข้าหน่วยความจำ
ถ้าถูกถามเรื่องจำนวน connection: peak ของ role แอปคือ 39 จากเพดาน 50 (ดู Q6)

## Slide 16 (q6)
CJ Smart Store Planner · Q6 · Workers and retries
Two workers, one job? Retries? Saved first?
Every job is a row in background_jobs, written before any worker runs it
บันทึกลงฐานข้อมูลก่อนประมวลผลเสมอ
server/adapters/postgres/jobs-repo.js:22
A worker claims a job with FOR UPDATE SKIP LOCKED, so two workers never take the same job
worker ตัวที่สองข้ามแถวที่ถูกล็อกไปทำงานถัดไป
server/adapters/postgres/jobs-repo.js:96
A failed job retries with backoff; a dedupe key stops a second copy of the same job
งานรายวันลองได้ 5 ครั้ง ถ้า worker ตาย lease หมดอายุแล้วงานถูกหยิบใหม่
server/src/jobs-scheduler.js:21
server/adapters/postgres/jobs-repo.js:20
User changes run one at a time under pg_advisory_xact_lock(20261022)
กันการแก้ผู้ใช้ชนกัน และต้องเหลือ Maintainer ที่ active อย่างน้อย 1 คน
server/src/users.js:18
Peak pool use is 39 ≤ 50 with 3 server pods; a production restore is queued and answers 202
3 pod × (10 + 3) = 39 · งาน migrate ใช้ role owner แยกต่างหาก
SPEC.md · Fact F02
server/routes/snapshots.js:145
Speaker notes:
คำตอบสั้น: งานทุกชิ้นเป็นแถวในตาราง background_jobs ก่อนที่ worker จะหยิบ และหยิบด้วย SKIP LOCKED ดังนั้นสอง worker ไม่มีทางทำงานเดียวกัน
retry: คำนวณ backoff ใน src/jobs-scheduler.js งานรายวันลอง 5 ครั้ง ถ้า worker ตายกลางทาง lease หมดอายุแล้วงานกลับเข้าคิว
ถ้าถูกถามว่าแก้แผนผังพร้อมกันชนกันไหม: ใช้ version check ได้ 409 (ดู Q2)
ถ้าถูกถามเรื่อง worker แยก pod: ค่าเริ่มต้นคือ PROCESS_ROLE=both (worker เป็น thread ใน pod เดียวกัน) ตัดสินแล้วใช้แบบนี้ (2 releases) เหมือน procurement ที่รัน worker ในคอนเทนเนอร์เดียวกับแอป

## Slide 17 (q7)
CJ Smart Store Planner · Q7 · Logs, audit and admins
Logs, the audit trail, and the seed admin?
audit_logs cannot be changed: UPDATE, DELETE and TRUNCATE are revoked; the app role only selects and inserts
ลบหรือแก้ร่องรอยย้อนหลังไม่ได้แม้แต่ตัวแอป เก็บอย่างน้อย 1 ปี (SPEC.md §6.6)
db/migrations/002_audit_logs_immutable.sql:14
db/migrations/002_audit_logs_immutable.sql:21
App and UX logs go to Elasticsearch when ELASTICSEARCH_URL is set; log meta is capped at 8 KB
ระยะเก็บ log 1 ปีเป็นมาตรฐานของ SRE (ELK)
server/src/config-rules.js:273
server/src/telemetry-redaction.js:13
The seed admins are the e-mails in ADMIN_EMAILS; they start as active Maintainers
เราจะใส่อีเมลของบุคคลที่มีชื่อ ไม่ใช่บัญชีกลาง ยืนยันตอนตั้งค่า production
server/db/init.js:68
A higher role needs a request that another active Maintainer approves, for 365 days at most
อนุมัติให้ตัวเองไม่ได้ ถ้าไม่มีคำขอจะได้ 409
server/src/access-governance.js:13
server/services/userStore.js:369
Named owners review access each quarter, due in 15 days; 90 days without sign-in suspends an account
ผู้ทบทวนคือรายชื่อใน ACCESS_REVIEW_OWNER_EMAILS
server/src/access-governance.js:17
server/src/access-governance.js:16
Speaker notes:
คำตอบสั้น: audit_logs เป็นแบบเขียนเพิ่มได้อย่างเดียว ฐานข้อมูลเองไม่ให้แก้หรือลบ log ของแอปและเหตุการณ์ UX ส่งเข้า Elasticsearch ของ SRE
เรื่อง seed admin: คณะกรรมการถามทีม Fraud Agent ว่าต้องเป็นชื่อคนหรือไม่ ระบบเราใช้อีเมลใน ADMIN_EMAILS ซึ่งเราจะใส่อีเมลของคนที่มีชื่อ
ใครรีวิว audit log เป็นประจำ: ยังไม่ได้กำหนดผู้รับผิดชอบ ถ้าถูกถามให้บอกว่าจะกำหนดพร้อม Control Evidence (ตอนนี้ที่กำหนดแล้วคือการทบทวนสิทธิ์รายไตรมาส)

## Slide 18 (q8)
CJ Smart Store Planner · Q8 · Cyber Security and DPO
Which controls will Cyber and the DPO ask for?
Control Evidence: all 18 controls are drafted with their evidence
ร่างครบทั้งด้านบริหาร เทคนิค และกายภาพ
docs/ai-clinic/3. Cyber Sec & RA/
FM-RC-35 risk: we propose 25 gross and 9 residual; Cyber sets the final score
เป็นคะแนนที่เสนอ ไม่ใช่คะแนนสุดท้าย
docs/ai-clinic/3. Cyber Sec & RA/
Web controls: a pinned CSP, CSRF checked before the body is read, 600 API requests a minute per user
ตรวจ CSRF ด้วย cookie __Host-sp_csrf ก่อนอ่าน body ของคำขอ
web/security-headers.conf:14
server/router/app.js:133
server/router/app.js:123
Personal data: staff e-mail and display name, and the client IP in logs
ไม่มีข้อมูลลูกค้า แผนผังสาขาเสนอให้จัดเป็น Highly Confidential
db/migrations/001_initial_schema.sql:17
server/services/logger.js:144
Still needs a person: DPIA decision, data owner, data class, the Google question, pentest window
รอ DPO, Data Governance, Cyber และเจ้าของธุรกิจ
17 checklist rows need a person
Speaker notes:
คำตอบสั้น: เอกสาร CAB ของทั้ง 4 สายร่างไว้แล้วใน docs/ai-clinic/ (DPIA, DG Design Review, Control Evidence, FM-RC-35, MEMO, FM-TC-PT) และมีรายการชัดเจนว่าข้อไหนต้องให้คนตัดสิน
ในการรีวิว Fraud Agent คณะกรรมการบอกว่า CyberSec, Governance และ DPO จะออกข้อกำหนด control measure เอง เราจึงเตรียม Control Evidence ไว้ก่อนทั้ง 18 ข้อ
ข้อที่ยังเปิด: การตัดสิน DPIA, เจ้าของข้อมูล, ชั้นความลับของแผนผัง, คำถามเรื่อง Google และช่วงเวลา pentest

## Slide 19 (close)
CJ Smart Store Planner · Enterprise Architect review · decisions
Architecture is decided; four items need people
Eight sign-off decisions are made, each as hr-pms runs on the same platform
2 releases · PreSync Job แยก · AUTH_AUTO_PROVISION=0 · site-planner.cjexpress.info · Bearer id_token · secret Cloud SQL ของ SRE · TRUST_PROXY=2 · runner cjexpress-internal
SRE applies them before go-live, first the id_token flag on oauth2-proxy
รายการอยู่ใน docs/UAT_GO_LIVE.md หัวข้อ 1
Name the data owner, confirm the data class, and decide the Google question
Data Governance และ DPO
Set the pentest window and the go-live date
Cyber และ AI CoE PM
Speaker notes:
ด้านสถาปัตยกรรมตัดสินครบแล้ว ทุกข้อที่เดิมยังเปิดอยู่ใช้แบบของ hr-pms ซึ่งรันบนแพลตฟอร์ม SRE เดียวกัน ข้อที่ hr-pms ไม่มีคำตอบใช้แบบของแอป procurement
ข้อที่ต้องย้ำกับ SRE: oauth2-proxy ต้องส่ง id_token (--set-authorization-header=true) เพราะแอปเราไม่เชื่อ header อีเมลอย่างเดียวบน production
ที่ยังต้องให้คนตัดสินไม่ใช่เรื่องสถาปัตยกรรม: เจ้าของข้อมูล ชั้นความลับ คำถามเรื่อง Google ช่วง pentest และวัน go-live
ช่องว่างที่รู้แล้ว: แผนภาพลำดับ S2/S3 และหัวข้อ Cyber Assessment Triggers ต้องเขียนใหม่ (checklist A4 และ C9)

