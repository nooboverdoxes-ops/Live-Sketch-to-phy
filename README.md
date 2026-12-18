# Space Sketch Studio (Open House Demo)

โปรเจค Demo สำหรับงาน Open House — วาดตัวละครบน **iPad / มือถือ** หรือ **สแกนภาพวาดจากกระดาษจริง** แล้วให้ **Meta `AnimatedDrawings` (แบบไม่ใช้ Docker)** ใส่กระดูกอัตโนมัติส่งขึ้นไปเต้นและลอยเคว้งคว้างในอวกาศบน **จอโปรเจกเตอร์** แบบ Real-time พร้อมกันหลายคน!

## ✨ ฟีเจอร์หลัก
- **วาดบน iPad / มือถือ หรือ สแกนกระดาษจริง**: ตัดพื้นหลังกระดาษขาวออกอัตโนมัติพร้อมคงขอบกระดาษตัดแปะ (Paper Cutout)
- **Auto-Rigging & Motion Capture (Meta `AnimatedDrawings` — ไม่ใช้ Docker)**: เลือกท่าได้ 6 ท่า (ท่าเต้น, โบกมือ, กระโดด, กระโดดตบ, ท่าแด๊บ, ซอมบี้) เรนเดอร์เงียบๆ เบื้องหลัง
- **เล่นพร้อมกันหลายคน + ป้ายชื่อเจ้าของผลงาน**: สแกน QR Code จากจอใหญ่เพื่อเข้าร่วมวาดพร้อมกันได้หลายเครื่อง มี Undo แยกของแต่ละคน
- **ทำงาน Offline 100%**: ไม่ต้องใช้อินเทอร์เน็ตและไม่ต้องใช้ API Key (ขอแค่คอมกับ iPad/มือถืออยู่ Wi-Fi วงเดียวกัน)

## 🚀 วิธีติดตั้งบนเครื่องใหม่ (ทำครั้งเดียว)
1. ติดตั้ง **Node.js** และ **Miniconda** (ติ๊ก `Add to PATH` ตอนติดตั้ง)
2. รันสคริปต์ติดตั้งอัตโนมัติใน PowerShell:
   ```powershell
   .\setup.ps1
   ```
   *(สคริปต์จะลง `npm install`, โคลน `AnimatedDrawings`, สร้าง Conda Python 3.8 และติดตั้งแพ็กเกจให้อัตโนมัติครบจบในครั้งเดียว!)*

## ▶️ วิธีรันใช้งาน
```powershell
npm run dev
```
- **หน้าจอใหญ่ (โปรเจกเตอร์)**: เปิด `http://localhost:3000/stage`
- **iPad / มือถือ**: สแกน QR Code ที่มุมขวาล่างของหน้า `/stage` เพื่อเข้า `/draw`

## 📁 โครงสร้างโปรเจค
- `server.js` — Express + Socket.io Server (ซิงค์ฟิสิกส์ 60fps + เรียก Python Auto-Rigger)
- `animate_bridge.py` — สคริปต์ Python แยกภาพตัวละคร + วางจุดข้อต่อ 16 จุด + เรนเดอร์ GIF พื้นหลังโปร่งใสด้วย `AnimatedDrawings`
- `physics/` — 2D Zero-G Physics Engine (`world.js`, `sketchRecognizer.js`)
- `public/` — หน้าเว็บ (`/`, `/stage`, `/draw`) + Canvas Renderer + Paper Cutout Scanner + Web Audio Sound FX
- `AnimatedDrawings/` — Meta AI AnimatedDrawings Engine
