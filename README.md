# EduTime Desktop (Windows)

Vahid **EduTime** desktop tətbiqi (`EduTime.exe` / `EduTime-Setup.exe`) — kilidli imtahan rejimi və on-demand QEMU + `zstd` laboratoriyaları üçün.

## Branch & Release Axını

- **`dev` branch** → `build-demo` job-u işə düşür:
  - `EduTime-Demo-Setup.exe` (`demo.edutime.az`, ayrı `Programs\EduTimeDemo` qovluğu)
  - R2 yolu: `https://cdn.edutime.az/demo/EduTime-Demo-Setup.exe` və `demo/latest.yml`
- **`main` branch** → `build-prod` job-u işə düşür:
  - `EduTime-Setup.exe` (`edutime.az`, `Programs\EduTime` qovluğu)
  - R2 yolu: `https://cdn.edutime.az/EduTime-Setup.exe` və `latest.yml`

## Təhlükəsizlik & CI Dəyişənləri

Bu repoda heç bir R2 açarı, şifrə və ya sertifikat saxlanılmır. GitLab **Settings → CI/CD → Variables** bölməsində **Masked = ON** və **Protected = ON** olaraq aşağıdakı dəyişənləri təyin edin:

- `R2_ACCESS_KEY` *(Masked, Protected)*
- `R2_SECRET_KEY` *(Masked, Protected)*
- `R2_ENDPOINT` (`https://<account_id>.r2.cloudflarestorage.com`)
- `R2_BUCKET` (`edutime`)

macOS build-i GitHub Actions-dadır. Eyni adlı dəyişənləri GitHub **Settings → Secrets and variables → Actions** bölməsində də təyin edin. Workflow fayllarına presigned link yazmayın.

> **Qeyd:** Client-side Electron koduna (`main.js`, `labLauncher.js`, `desktop-config.json`) heç vaxt API/R2 write açarı yazmayın — `app.asar` istifadəçi cihazında çıxarıla bilər.
