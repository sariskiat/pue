# CJ Smart Store Planner: Presenter Script, Enterprise Architect Review

Source: deck-context.md (slides + speaker notes), version 1.0, 26 Nov 2026

## Slide 1: Enterprise Architect review
สวัสดีครับ วันนี้เราจะนำเสนอสถาปัตยกรรมของ CJ Smart Store Planner และคำตอบที่เตรียมไว้สำหรับคำถามของคณะกรรมการ
เริ่มที่สถานะก่อน: เราสร้างครบ Phase 0–7 บน branch refactor/hexagonal-gke แล้ว แต่ยังไม่ deploy ขึ้น GKE
ส่วนแรก 8 หน้าเป็นภาพสถาปัตยกรรม ตามแบบของชุดรีวิว procurement
ส่วนที่สองเป็นคำตอบของคำถามที่คณะกรรมการถามในการรีวิว Fraud Agent
ทุกคำตอบมีบรรทัดโค้ดอ้างอิง (file:line) และทุกข้อตัดสินด้านสถาปัตยกรรมใช้แบบของ hr-pms ซึ่งรันบนแพลตฟอร์มเดียวกัน

**ถ้าถูกถาม:** ตอนนี้ระบบอยู่บน production แล้วหรือยัง → ยังครับ สร้างครบ Phase 0–7 บน branch refactor/hexagonal-gke แต่ยังไม่ deploy ขึ้น GKE

## Slide 2: The system in one slide
ระบบนี้เป็นเว็บแอปให้พนักงานวางผังสาขา วาดผัง และตรวจผังสาขาใหม่
ส่วนที่ใช้งานมี 5 ส่วน: Site plan workspace, Overrides, Export, Administration และ Background work
รูปร่างระบบเล็ก: server Node 22 กับ Express 4 แบบ hexagonal, web container เป็น nginx กับ 32 classic browser scripts, และ PostgreSQL หนึ่ง schema ชื่อ site_planner
ไม่มี AI และไม่มีระบบ CJ อื่นส่งข้อมูลเข้ามา
ตัวเลขคือ 99 API operations, 14 tables, 3 roles, 5 migrations และ 816 automated tests ซึ่งยังมี QA อีก 10,000 กรณีใน make qa

**ถ้าถูกถาม:** ทำไมไม่ใช้ React → ข้อกำหนดใน SPEC คือคง stack ที่เล็กที่สุด จึงเก็บ 32 สคริปต์เดิมไว้

## Slide 3: Context: who uses it, and what it reaches
ผู้ใช้คือพนักงาน CJ เท่านั้น ที่เข้าผ่าน Istio gateway และ oauth2-proxy ของ SRE บน Google Cloud
ระบบเชื่อมออกนอกแค่ Entra ID, Google Maps, Longdo และ SMTP relay
ไม่มีระบบ CJ อื่นส่งข้อมูลเข้ามา
ในแผนภาพ เส้นทึบคือการเรียกผ่านเครือข่าย เส้นประคือเบราว์เซอร์โหลดแผนที่และ Places ของ Google เอง
ทุกอย่างในกรอบ Google Cloud เป็นของแพลตฟอร์ม SRE: gateway, Vault, log platform และ Cloud SQL

**ถ้าถูกถาม:** เชื่อม SAP หรือระบบอื่นไหม → ไม่เชื่อม พนักงานวาดผังเอง

## Slide 4: Containers
มี 2 GitOps releases คือ site-planner-server กับ site-planner-web ตามข้อตัดสินใน SPEC.md
มีแค่ web container ที่รับ traffic จาก gateway แล้ว nginx ส่ง /api ต่อพร้อม proxy secret ไปที่ server
server ตรวจ proxy secret ก่อน แล้วจึงตรวจ id_token
worker เป็น thread ในเซิร์ฟเวอร์ pod (PROCESS_ROLE=both) ไม่ได้แยก pod
migration เป็น standalone PreSync job เพราะ databaseMigrationJob ของ chart ใช้ envFrom เดียวกับ server ดังนั้นรหัส owner จึงไม่ถึง app pods

**ถ้าถูกถาม:** server ต่อ Cloud SQL อย่างไร และออกนอกระบบได้ที่ไหน → ใช้ role site_planner_app ใช้ connection สูงสุด 39 จาก 50 และออกได้เฉพาะ Google Maps, Longdo WMS, Entra JWKS และ SMTP relay

## Slide 5: Runtime and trust boundaries
ภาพนี้คือ Figure 1 ของหน้า service-architecture.html และรายละเอียดเท่ากับ docs/architecture/runtime.html
ขั้นแรก Istio กับ oauth2-proxy ของ SRE ลงชื่อเข้าใช้ด้วย Entra ID ที่ขอบเครือข่าย แล้วส่งต่อเฉพาะไปที่ web:80
ขั้นสอง มีแค่ nginx ที่ถือ X-SP-Proxy-Secret และหน้า HTML ที่ต้องล็อกอินอยู่นอก root ส่งผ่าน X-Accel-Redirect
ขั้นสาม server ตรวจ secret, CSRF, ตัวตนด้วย JWKS แล้วจำกัดอัตรา ก่อนอ่าน body ของคำขอ
ขั้นสี่ ออกนอกระบบได้เฉพาะ Google Maps, Longdo WMS, Entra JWKS และ SMTP

**ถ้าถูกถาม:** ยิงตรงเข้า server ได้ไหม → ไม่ได้ ถ้าไม่มี X-SP-Proxy-Secret จะได้ 404 และแม้ผ่าน proxy มา server ก็ยังตรวจลายเซ็น id_token เอง

## Slide 6: The code: hexagonal, imports point inward
โค้ดเป็นแบบ hexagonal: กฎทางธุรกิจอยู่ใน src/ เป็นฟังก์ชันล้วน ไม่มี I/O
src/ ไม่ import pg, fs, zlib, express หรือ fetch และ tsc กับ ESLint ตรวจข้อนี้
การต่อฐานข้อมูลและระบบภายนอกอยู่ใน adapters/
มี setback checks ชุดเดียวคือ app/shared/plan-checks.js ใช้ทั้งในเบราว์เซอร์และบน server
จุดที่ต้องพูดตรง ๆ: ข้อกำหนดบอกว่า main.js เป็นไฟล์เดียวที่สร้าง adapter แต่ตอนนี้ยังมีอีก 5 โมดูลที่สร้างเอง

**ถ้าถูกถาม:** ช่องว่างนี้จะจัดการอย่างไร → บันทึกไว้ใน tasks/deviations.md และรอเจ้าของตัดสินว่าจะย้ายเข้า main.js หรือเขียนข้อยกเว้นใน SPEC

## Slide 7: Data: one database, one schema
ข้อมูลอยู่ใน Cloud SQL PostgreSQL 16 ฐานข้อมูลเดียว schema เดียวชื่อ site_planner มี 14 ตาราง
จัดเป็น 5 กลุ่ม: Plans, Users and access, Work, Records และ Content
ไม่มีไฟล์เก็บนอกฐานข้อมูล snapshot เก็บเป็นก้อนละ 1 MiB ในตาราง
มี 2 roles: site_planner_owner ใช้ตอน migrate เท่านั้น ส่วน site_planner_app อ่านเขียนได้ และกับ audit_logs ทำได้แค่ SELECT กับ INSERT
เก็บงานที่เสร็จ 30 วัน, notifications ที่อ่านแล้ว 90 วัน และ snapshots 30 วัน (อย่างน้อย 3)

**ถ้าถูกถาม:** ย้อนกลับไปใช้ image เก่าได้ไหม → Migrations 001–005 เพิ่มอย่างเดียว ยกเว้น 004 ที่ตั้งบัญชีที่ถูกระงับเป็น planner แล้วเพิ่ม CHECK จึงย้อนไป image ที่เก่ากว่า Phase 3 บน production ไม่ได้

## Slide 8: Capacity and quality today
ผู้ใช้เป็นพนักงานวางผังสาขาของ CJ ใน 3 roles และจำนวนผู้ใช้ยังรอเจ้าของธุรกิจ ซึ่งไม่ใช่ข้อตัดสินด้านสถาปัตยกรรม
ขีดจำกัดข้อมูลจาก SPEC.md: แผนผังละไม่เกิน 2 MiB และ 1,000 วัตถุ, เจ้าของละ 100 แผนผัง, เก็บ 20 รุ่นล่าสุด และ snapshot ไม่เกิน 1 GiB
replica คือ web กับ server อย่างละ 2 (HPA ไปถึง 4 และ 3) ซึ่งเป็นค่ามาตรฐานของ SRE
การกู้คืนใช้ Cloud SQL daily backups กับ point-in-time recovery ของ SRE และ application snapshots 30 วัน
คุณภาพคือ 816 automated tests, 10,000 QA cases, และ ESLint กับ tsc บน src/

**ถ้าถูกถาม:** peak connection มาจากไหน → peak 39 = 3 pod × (10 + 3) ไม่เกินเพดาน 50 ของ role แอป

## Slide 9: Delivery: from a change to production
ทุก merge request รัน lint, unit tests และ QA 10,000 กรณีใน CI
CI มี 5 stage: quality-gate, build-and-push, update-gitops dev, prod-retag และ update-gitops prod
เมื่อ merge เข้า main จะ build 3 images ครั้งเดียว (tag dev-sha) แล้ว dev อัปเดตเองผ่าน GitOps กับ ArgoCD
production ต้องมีคนกด retag ใช้ image เดิม ไม่ build ใหม่
ทุกครั้งที่ ArgoCD sync จะรัน PreSync migrate job ก่อน แล้วจึงขึ้น pod ใหม่

**ถ้าถูกถาม:** rollback ทำอย่างไร → ตั้ง tag เดิมกลับ ทำได้เพราะ SQL migration เพิ่มอย่างเดียว (ยกเว้น 004)

## Slide 10: Questions we expect, answered for our system
ตั้งแต่หน้านี้เป็นส่วนที่สอง: คำถามจากการรีวิว Fraud Agent จัดเป็น 8 กลุ่ม
กลุ่มคือ Scope and users, Input and other systems, Sign-in, Platform, Storage, Workers and retries, Logs audit and admins, และ Cyber Security and DPO
แต่ละหน้าตอบด้วยระบบของเรา พร้อมบรรทัดโค้ดที่ยืนยันคำตอบ
ในการรีวิว Fraud Agent คณะกรรมการถามเกือบ 2 ชั่วโมง และคำถามส่วนใหญ่อยู่ใน 8 กลุ่มนี้

**ถ้าถูกถาม:** ทำไมไม่มีคำถามเรื่อง template เอกสารหรือบริบทแชท → คำถามเฉพาะของ Fraud Agent (template เอกสาร ใบแจ้งความ บริบทแชท) ไม่มีในระบบเรา จึงไม่ได้ใส่

## Slide 11: Who uses the system, and who is the admin?
ผู้ใช้คือพนักงาน CJ เท่านั้น ใน 3 บทบาท: Planner, Staff Admin และ Maintainer
ไม่มีลูกค้าและไม่มีแอปมือถือ และบทบาทถูกบังคับด้วย CHECK ในฐานข้อมูล
Planner เห็นเฉพาะแผนผังของตัวเอง ส่วน Staff Admin ขึ้นไปเห็นทั้งหมด
มีแค่ Staff Admin และ Maintainer ที่เข้าหน้าจัดการผู้ใช้ได้ และบัญชี guest จากองค์กรอื่น (#EXT#) ที่ไม่ได้ลงทะเบียนจะถูกปฏิเสธ
จุดที่ยังเปิดคือจำนวนผู้ใช้: ยังไม่มีตัวเลข รอเจ้าของธุรกิจ

**ถ้าถูกถาม:** Maintainer ต่างจาก Staff Admin อย่างไร → Maintainer เป็นผู้อนุมัติคำขอสิทธิ์ระดับสูง (ดู Q7) และต้องมี Maintainer ที่ active อย่างน้อย 1 คนเสมอ
**อ้างอิง:** db/migrations/001_initial_schema.sql:20 · server/routes/plans.js:49 · server/routes/admin-users.js:43 · server/routes/auth.js:347

## Slide 12: Where does the input come from? Any other system?
input มาจากพนักงานวาดผังเองบนเบราว์เซอร์ ไม่มีระบบ CJ อื่นส่งข้อมูลเข้ามา
การบันทึกเช็ก version และตอบ 409 เมื่อชนกัน เป็น optimistic lock
admin เพิ่มผู้ใช้ทีละคนหรือผ่าน CSV และบน production ไม่สร้างบัญชีอัตโนมัติ (AUTH_AUTO_PROVISION=0 เหมือน hr-pms)
ข้อมูลแผนที่อ่านอย่างเดียว: Static Maps ได้พิกัดกลาง ระดับซูม และขนาด ส่วน Longdo WMS ได้กรอบพื้นที่
จุดที่ต้องพูดตรง ๆ: พิกัดกลางของ Static Map คือที่ตั้งของแผนผัง จึงเท่ากับตำแหน่งสาขาที่วางแผนไปถึง Google ข้อนี้เป็นคำถามเปิดของ Data Governance (DPIA R7) ยังไม่ได้ยอมรับ

**ถ้าถูกถาม:** แก้แผนผังพร้อมกันสองคนเกิดอะไร → คนที่บันทึกทีหลังได้ 409 และต้องโหลดรุ่นล่าสุดก่อน
**อ้างอิง:** server/routes/plans.js:218 · server/routes/admin-users.js:443 · server/routes/admin-users.js:442 · SPEC.md Decision 3 · server/routes/maps.js:449 · server/routes/parcels.js:58 · web/public/js/map.js:61 · web/public/js/map.js:118

## Slide 13: Which OAuth flow, and where is the token exchanged?
OAuth flow แบบ authorization code กับ Entra ID ทำที่ oauth2-proxy ของแพลตฟอร์ม SRE แอปไม่ได้แลก code เอง
oauth2-proxy ส่ง id_token เป็น Bearer header (--set-authorization-header=true) เหมือน hr-pms ตามข้อตัดสินใน Decision 4
แม้ผ่าน proxy มาแล้ว server ก็ยังตรวจลายเซ็น RS256 กับ JWKS ของ Entra อีกชั้น
ใน proxy mode แอปไม่ถือ Entra client secret และถ้าไม่มี X-SP-Proxy-Secret ทุก route ยกเว้น probes ตอบ 404
ข้อควรรู้: แอป procurement บน prod ยังไม่ได้รับ id_token (ณ 19 พ.ย. 2026) จึงเป็นเงื่อนไขที่ SRE ต้องเปิดก่อน go-live ของเรา

**ถ้าถูกถาม:** guest จากภายนอกเข้าได้ไหม → ไม่ได้ ถ้าไม่ได้ลงทะเบียนไว้ (ดู Q1)
**อ้างอิง:** SPEC.md Decision 4 · server/adapters/identity/entra-oidc.js:118 · server/src/config-rules.js:224 · server/middleware/proxy-identity.js:42 · server/routes/auth.js:177

## Slide 14: Which namespace, accounts and secrets?
ระบบอยู่ใน GKE namespace ai-coe ร่วมกับโปรเจกต์อื่นของ AI CoE ผ่าน SRE GitOps และ ArgoCD
โดเมนคือ site-planner.cjexpress.info เหมือน hr-pms.cjexpress.info และใช้ chart, gateway และ oauth2-proxy ของ SRE
มี 3 images: web (nginx, uid 1001, read-only root), server และ migrate ซึ่ง migrate รันเฉพาะงาน PreSync
จุดแข็งคือแยก role ฐานข้อมูล: owner ใช้แค่ตอน migrate ส่วน app ทำได้แค่อ่านเขียน และกับ audit_logs ทำได้แค่ SELECT, INSERT
secrets มาจาก Vault ExternalSecrets เท่านั้น ไม่มาจาก Git หรือ image

**ถ้าถูกถาม:** ใช้ service account หรือ Workload Identity ไหม → ไม่ใช้ ระบบเราไม่ใช้ GCS หรือ BigQuery ส่วน Cloud SQL ใช้ secret ของ SRE (DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD) เหมือน hr-pms
**อ้างอิง:** docs/DEPLOY_GKE.md:1 · tasks/todo.md:100 · db/roles/provision_roles.sql:22 · docs/ENV_VAULT.md · server/src/config-rules.js:188 · SPEC.md Decision 5

## Slide 15: Where are files stored, and is it fast enough?
ไม่มี object storage ทุกอย่างเป็นแถวใน Cloud SQL PostgreSQL 16: plans, jobs และ snapshots
จึงไม่มี GCS ไม่ต้องตั้ง bucket หรือสิทธิ์ storage
แต่ละแผนผังเก็บ 20 รุ่นล่าสุด รุ่นที่เก่ากว่าถูกตัดออก ขนาดข้อมูลจึงไม่โตไม่สิ้นสุด
snapshot เป็นก้อน BYTEA ละ 1 MiB จำกัด 1 GiB และ 100:1 อ่านแผนผังทีละ 10 แถว เพื่อไม่ให้หน่วยความจำของ pod ล้น
PDF กับ PNG สร้างฝั่งเบราว์เซอร์ด้วย jsPDF ไม่มีไฟล์ export เก็บบนเซิร์ฟเวอร์ และ snapshots เก็บ 30 วัน อย่างน้อย 3 เสมอ

**ถ้าถูกถาม:** เรื่องจำนวน connection → peak ของ role แอปคือ 39 จากเพดาน 50 (ดู Q6)
**อ้างอิง:** SPEC.md §4 · server/src/plans.js:19 · server/src/snapshots.js:14 · server/src/snapshots.js:27 · server/src/snapshots.js:12 · server/routes/maps.js:4

## Slide 16: Two workers, one job? Retries? Saved first?
ทุกงานเป็นแถวในตาราง background_jobs ก่อนที่ worker จะหยิบไปทำ
worker หยิบงานด้วย FOR UPDATE SKIP LOCKED ดังนั้นสอง worker ไม่มีทางทำงานเดียวกัน
งานที่ล้มเหลวลองใหม่ด้วย backoff และ dedupe key กันงานซ้ำ งานรายวันลองได้ 5 ครั้ง
ถ้า worker ตายกลางทาง lease หมดอายุแล้วงานกลับเข้าคิว
การแก้ผู้ใช้ทำทีละรายการภายใต้ pg_advisory_xact_lock(20261022) และ peak pool คือ 39 ไม่เกิน 50 ด้วย 3 server pods

**ถ้าถูกถาม:** worker แยก pod ได้ไหม → ค่าเริ่มต้นคือ PROCESS_ROLE=both (worker เป็น thread ใน pod เดียวกัน) ตัดสินแล้วใช้แบบนี้ (2 releases) เหมือน procurement
**อ้างอิง:** server/adapters/postgres/jobs-repo.js:22 · server/adapters/postgres/jobs-repo.js:96 · server/src/jobs-scheduler.js:21 · server/adapters/postgres/jobs-repo.js:20 · server/src/users.js:18 · SPEC.md Fact F02 · server/routes/snapshots.js:145

## Slide 17: Logs, the audit trail, and the seed admin?
audit_logs แก้ไม่ได้: UPDATE, DELETE และ TRUNCATE ถูกถอนสิทธิ์ และ role ของแอปทำได้แค่ SELECT กับ INSERT
เก็บอย่างน้อย 1 ปี (SPEC.md §6.6)
log ของแอปและเหตุการณ์ UX ส่งเข้า Elasticsearch ของ SRE เมื่อตั้ง ELASTICSEARCH_URL และ log meta จำกัด 8 KB
seed admin คืออีเมลใน ADMIN_EMAILS เริ่มเป็น Maintainer ที่ active ซึ่งเราจะใส่อีเมลของบุคคลที่มีชื่อ ไม่ใช่บัญชีกลาง
สิทธิ์ที่สูงขึ้นต้องมีคำขอที่ Maintainer อีกคนอนุมัติ ไม่เกิน 365 วัน และผู้ทบทวนสิทธิ์รายไตรมาสคือรายชื่อใน ACCESS_REVIEW_OWNER_EMAILS

**ถ้าถูกถาม:** ใครรีวิว audit log เป็นประจำ → ยังไม่ได้กำหนดผู้รับผิดชอบ จะกำหนดพร้อม Control Evidence (ตอนนี้ที่กำหนดแล้วคือการทบทวนสิทธิ์รายไตรมาส)
**อ้างอิง:** db/migrations/002_audit_logs_immutable.sql:14 · db/migrations/002_audit_logs_immutable.sql:21 · server/src/config-rules.js:273 · server/src/telemetry-redaction.js:13 · server/db/init.js:68 · server/src/access-governance.js:13 · server/services/userStore.js:369 · server/src/access-governance.js:17 · server/src/access-governance.js:16

## Slide 18: Which controls will Cyber and the DPO ask for?
เอกสาร CAB ของทั้ง 4 สายร่างไว้แล้วใน docs/ai-clinic/ และ Control Evidence ร่างครบทั้ง 18 ข้อ
ในการรีวิว Fraud Agent คณะกรรมการบอกว่า CyberSec, Governance และ DPO จะออกข้อกำหนดเอง เราจึงเตรียมไว้ก่อน
FM-RC-35 เราเสนอ 25 gross และ 9 residual แต่เป็นคะแนนที่เสนอ Cyber เป็นผู้กำหนดคะแนนสุดท้าย
web controls คือ CSP แบบ pinned, ตรวจ CSRF ก่อนอ่าน body และจำกัด 600 API requests ต่อนาทีต่อผู้ใช้
ข้อมูลส่วนบุคคลคืออีเมลและชื่อที่แสดงของพนักงาน กับ client IP ใน logs ไม่มีข้อมูลลูกค้า
ข้อที่ยังต้องให้คนตัดสิน: การตัดสิน DPIA, เจ้าของข้อมูล, ชั้นความลับ, คำถามเรื่อง Google และช่วงเวลา pentest ซึ่งมี 17 checklist rows

**ถ้าถูกถาม:** แผนผังสาขาจัดชั้นความลับอย่างไร → เราเสนอให้เป็น Highly Confidential แต่ยังรอ DPO, Data Governance, Cyber และเจ้าของธุรกิจ
**อ้างอิง:** docs/ai-clinic/3. Cyber Sec & RA/ · web/security-headers.conf:14 · server/router/app.js:133 · server/router/app.js:123 · db/migrations/001_initial_schema.sql:17 · server/services/logger.js:144

## Slide 19: Architecture is decided; four items need people
ด้านสถาปัตยกรรมตัดสินครบแล้ว: 8 ข้อตัดสิน แต่ละข้อใช้แบบของ hr-pms ที่รันบนแพลตฟอร์ม SRE เดียวกัน
ข้อที่ hr-pms ไม่มีคำตอบ ใช้แบบของแอป procurement
SRE ต้องทำก่อน go-live โดยเรื่องแรกคือเปิด id_token flag บน oauth2-proxy เพราะแอปเราไม่เชื่อ header อีเมลอย่างเดียวบน production
ที่ยังต้องให้คนตัดสิน: ระบุเจ้าของข้อมูล ยืนยันชั้นความลับ และตัดสินคำถามเรื่อง Google (Data Governance และ DPO) กับกำหนดช่วง pentest และวัน go-live (Cyber และ AI CoE PM)
ช่องว่างที่รู้แล้ว: แผนภาพลำดับ S2/S3 และหัวข้อ Cyber Assessment Triggers ต้องเขียนใหม่ (checklist A4 และ C9)

**ถ้าถูกถาม:** รายการที่ SRE ต้องทำอยู่ที่ไหน → อยู่ใน docs/UAT_GO_LIVE.md หัวข้อ 1
