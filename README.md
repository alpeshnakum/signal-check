# Signal Check

Landing page that records device, location and network information from the
visitor's browser on load, stores each visit in MongoDB, and emails a report
(once per visitor). A visible notice tells visitors that data is recorded.

## Layout

| Path                 | Role                                                     |
| -------------------- | -------------------------------------------------------- |
| `public/index.html`  | Static home page + client collector (served at `/`)      |
| `api/collect.js`     | Serverless endpoint (Vercel): save to Mongo + email      |
| `mailer.js`          | Nodemailer transport + HTML report builder               |
| `server.js`          | Express server for local dev only (excluded from Vercel) |

## Environment variables

Set these in **Vercel → Project → Settings → Environment Variables** (never commit them):

| Variable        | Example                                                      |
| --------------- | ----------------------------------------------------------- |
| `MONGO_URI`     | `mongodb+srv://user:pass@cluster.mongodb.net/?retryWrites=true` |
| `DB_NAME`       | `session-keep`                                              |
| `COLLECTION`    | `sessions`                                                  |
| `SMTP_HOST`     | `smtp.gmail.com`                                            |
| `SMTP_PORT`     | `587`                                                       |
| `SMTP_USER`     | `you@gmail.com`                                             |
| `SMTP_PASS`     | Gmail 16-char App Password                                  |
| `SMTP_FROM`     | `you@gmail.com`                                             |
| `MAIL_TO`       | `a@x.com, b@y.com` (comma-separated)                        |
| `EMAIL_MODE`    | `first` (once per visitor) or `every`                      |

See `.env.example`. For local development copy it to `.env` and run `npm start`.

## Local development

```bash
npm install
npm start          # http://localhost:3000
```

## Deploy (Vercel)

1. Import this GitHub repo in Vercel.
2. Add the environment variables above.
3. Deploy. The static page is served at `/`; the collector posts to `/api/collect`.
