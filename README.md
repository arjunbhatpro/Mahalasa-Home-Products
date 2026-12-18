# Mahalasa Home Products — MySQL edition

React frontend, FastAPI backend, MySQL via asynchronous SQLAlchemy. Existing API routes and frontend are retained. Tables are created automatically at startup. Cart and order line items are separate relational tables; product options and images use JSON columns. Historical order customer/product identifiers are retained even if those records are deleted.

## Windows setup
1. Start MySQL (MySQL Server or XAMPP). In MySQL Workbench or phpMyAdmin execute `CREATE DATABASE IF NOT EXISTS mahalasa CHARACTER SET utf8mb4;`.
2. Open PowerShell in the project root:
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
```
3. Edit backend/.env with your MySQL username/password, a strong JWT secret and admin password. The blank password example is for local XAMPP only.
```powershell
.\.venv\Scripts\python.exe seed_data.py
.\.venv\Scripts\python.exe -m uvicorn server:app --reload --port 5000
```
4. In a separate terminal from project root:
```powershell
cd frontend
Copy-Item .env.example .env
npm install
npm start
```
Website: http://localhost:3000 ; API docs: http://localhost:5000/docs.

No existing MongoDB records are migrated: the ZIP contains source and product seed data, not a database export. Payment/OTP integrations remain as in the original and are not production-ready. Existing test reports are historical, not MySQL test results.
