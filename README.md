# AutoGrade.ai
## Backend Base URL

- Default: `https://autograde-ai-9zve.onrender.com`
- Optional override in `.env`:

```dotenv
VITE_BACKEND_URL=https://autograde-ai-9zve.onrender.com
```

## Auth Model

- Protected endpoints require header: `Authorization: Bearer <authToken>`
- You can get `authToken` from:
1. `POST /api/auth/login`
2. `POST /api/auth/signup`
3. Google OAuth callback redirect query (`?accessToken=...`)

## Route List (Frontend Reference)

Base URL prefix for all routes below: `https://autograde-ai-9zve.onrender.com`

### Public Routes

1. `GET /`
Purpose: Root welcome text.

2. `GET /health`
Purpose: Health check plus Google OAuth config snapshot.

3. `GET /test`
Purpose: Backend-served HTML test console.

### Auth Routes

1. `POST /api/auth/login`
Body:
```json
{
  "email": "teacher@example.com",
  "fullName": "Teacher Name"
}
```
Purpose: Local login with auto-signup fallback.

2. `POST /api/auth/signup`
Body:
```json
{
  "email": "teacher@example.com",
  "fullName": "Teacher Name"
}
```
Purpose: Local account creation.

3. `GET /api/auth/google`
Purpose: Start Google OAuth login.

4. `GET /api/auth/google/signup`
Purpose: Start Google OAuth signup flow.

5. `GET /api/auth/google/callback`
Purpose: OAuth callback endpoint. Frontend usually does not call this directly.

### User Routes (Protected)

1. `GET /api/user`
Purpose: Current authenticated user profile.

### Classroom Routes (Protected)

1. `GET /api/classroom/courses`
Purpose: List active Google Classroom courses.
Query (optional): `pageSize`

2. `GET /api/classroom/coursework/notCreated/:courseId`
Purpose: Return only coursework whose `courseWorkId` does NOT exist in the database yet for the current user and course.
Query (optional): `orderBy`, `courseWorkStates`, `previewVersion`

3. `GET /api/classroom/coursework/created/:courseId`
Purpose: Return only coursework whose `courseWorkId` already exists in the database for the current user and course.
Query (optional): `orderBy`, `courseWorkStates`, `previewVersion`

4. `POST /api/classroom/createCoursework/:courseId`
Purpose: Create a Classroom assignment from an uploaded file and return `courseworkId` plus `driveId`.
Content-Type: `multipart/form-data`
Form fields:
- `file` required
- `title`
- `description`
- `maxPoints`
- `dueDate`
- `dueTime` optional (`HH:mm` or `HH:mm:ss`)

Notes:
- If `dueDate` is provided and `dueTime` is omitted, backend defaults to `23:59:00`.
- `maxPoints` is normalized to a number before sending to Google Classroom.

5. `POST /api/classroom/coursework/:courseId/:courseWorkId/submissions`
Purpose: Start background grading for submitted coursework.
Path params: `courseId`, `courseWorkId`
Content-Type: `multipart/form-data`
Form fields:
- `driveId`
- `rubricContext`
- `strictness` (`Easy` | `Medium` | `Hard`)
- `maxScore`
- `file` optional reference material
Response: queued job metadata including `jobId`.

6. `GET /api/classroom/coursework/:courseId/:courseWorkId/submissions/jobs/:jobId`
Purpose: Poll background grading job status and result.

7. `GET /api/classroom/dashboard/:courseId/:courseWorkId`
Purpose: Fetch saved grading results for dashboard use.

8. `PATCH /api/classroom/coursework/:courseId/:courseWorkId/submissions/marks`
Purpose: Sync stored scores back to Google Classroom student submissions.

### Drive Routes (Protected)

1. `GET /api/drive/download/:fileId`
Purpose: Download a Drive file to temp storage for verification.

2. `GET /api/drive/process/:fileId`
Purpose: End-to-end Drive -> GCS -> OCR flow for verification.

3. `GET /api/drive/gcs/test`
Purpose: GCS upload smoke test.

4. `POST /api/drive/extract/local`
Purpose: OCR/text extraction from a local upload.
Content-Type: `multipart/form-data`
Form field: `file`

5. `POST /api/drive/upload/local`
Purpose: Upload a local file to Google Drive and return `driveId`.
Content-Type: `multipart/form-data`
Form fields:
- `file` required
- `fileName` optional
- `folderId` optional

## Production Readiness Notes

### Critical Fixes Applied
- CourseWork schema mismatch resolved: `createCoursework` now stores `maxScore`, `strictness`, and `rubricContext` defaults to prevent database validation errors.
- Route naming normalized: `/coursework/created/:courseId` now returns stored coursework; `/coursework/notCreated/:courseId` returns un-synced coursework.

### Recommended Before Production
1. **Gate Test-Only Drive Endpoints**: Routes `/api/drive/download/:fileId`, `/api/drive/process/:fileId`, `/api/drive/gcs/test`, `/api/drive/extract/local` are test utilities. Either remove them or gate behind `NODE_ENV !== 'production'` check.
2. **Add Security Middleware**: Install and apply `helmet` for security headers, `express-rate-limit` for rate limiting on auth/upload/Drive routes.
3. **Review Auto-Signup**: The `/api/auth/login` endpoint auto-creates users if not found. Ensure this matches your intended onboarding flow.
4. **Remove or Gate Sensitive Logs**: `console.log` statements in grading and worker routes should use structured logging (Winston/Pino) with log level controls in production.

## Quick Frontend Usage Pattern

1. Login/signup to obtain `authToken`.
2. Store token in memory/localStorage.
3. Add `Authorization: Bearer <token>` to protected requests.
4. For long-running grading, call submissions route once, then poll job status route.

## Minimal Fetch Example

```js
const BASE = import.meta.env.VITE_BACKEND_URL || "https://autograde-ai-9zve.onrender.com";

async function login(email, fullName) {
	const res = await fetch(`${BASE}/api/auth/login`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ email, fullName }),
	});
	return res.json();
}

async function getUser(token) {
	const res = await fetch(`${BASE}/api/user`, {
		headers: { Authorization: `Bearer ${token}` },
	});
	return res.json();
}
```

