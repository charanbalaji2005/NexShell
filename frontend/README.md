# NexShell frontend

The Rust build embeds the compiled files in web/. MongoDB, Express and Node are only required for content changes and rebuilding the React bundle. Account, deployment, terminal and billing data stay in the Rust service.

From this directory with Node 24 and Docker installed, start the local content database with `docker start nex-content`. For a new development machine, use `docker run -d --name nex-content -p 127.0.0.1:27029:27017 mongo:8 --wiredTigerCacheSizeGB 0.25`. Alternatively set MONGO_URI to a private MongoDB instance.

Run `npm ci` and `npm run build`. The build seeds the home document once in nexshell.pages, reads it through a loopback Express endpoint and compiles static assets. Change the home document or edit the initial copy in build.mjs for a new database. Only put public content in this document. Rebuild after editing. Stop the local database with `docker stop nex-content` when finished.

Run `node verify.mjs` with Chrome installed for responsive checks and an isolated deployment flow with test HTTP and WebSocket responses. Run `cargo build --release --locked` in the project root on Linux to embed the new assets. For an existing installation, replace only the binary and restart the service. Retain /etc/nexshell/nexshell.env and /var/lib/nexshell. Verify HTTPS, sign in through Google, launch an instance, and test the browser shell and SSH gateway before releasing to customers.

The console shell, catalog and instance pages are in console.tsx. The adapted deployment, billing, admin and terminal handlers live in workflows.js. The old web/app.js is no longer served.
