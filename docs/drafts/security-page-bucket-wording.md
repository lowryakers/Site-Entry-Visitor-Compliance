# Draft: /security page wording once uploads are in the bucket (decision 0058)

Applied in PR-K (decision 0069) in its own commit, pending the owner's OK,
with one change: "A file opens only through a link…" reads "A file opens
through a link… there is no other way in" (copy rules, decision 0069). The
downloadable PDF (`entrisa-security.pdf`) is the owner's file and is not
regenerated here. Apply it to
`apps/api/src/site/guides.ts` (securityPage) then, in one change with the PDF.

```diff
@@ -119,13 +119,15 @@ ${pdf('entrisa-security.pdf')}
 <h2 id="backups">Backups</h2>
 <ul>
 <li>The database is backed up through Railway, encrypted at rest: daily, kept about a week; weekly, kept about a month. Backups expire on a rolling schedule, so deleted data leaves them as they expire.</li>
+<li><strong>Uploaded files</strong> (certificates, bills of lading) are kept in a separate private file bucket, which the database backups do not cover. Railway’s buckets have no versioning or snapshots, so a file deleted from the bucket cannot be restored from a backup.</li>
 </ul>
 <h2 id="hosting">Hosting and encryption</h2>
 <ul>
-<li>${product} runs on <strong>Railway</strong>: one application and one managed Postgres database, which also holds logos and uploaded documents.</li>
+<li>${product} runs on <strong>Railway</strong>: one application, one managed Postgres database (which also holds logos), and a private file bucket for uploaded documents and bills of lading.</li>
 <li><strong>Location:</strong> customer data is hosted in the United States, on Railway’s US West region.</li>
-<li><strong>In transit:</strong> served over HTTPS. The app reaches its database over Railway’s private network.</li>
-<li><strong>At rest:</strong> Railway encrypts stored data, including database volumes and backups (AES-256, keys managed by Railway), as Railway documents.</li>
+<li><strong>In transit:</strong> served over HTTPS. The app reaches its database over Railway’s private network, and the file bucket over HTTPS.</li>
+<li><strong>At rest:</strong> Railway encrypts stored data, including database volumes and backups (AES-256, keys managed by Railway), as Railway documents. Files in the bucket are encrypted at rest by Railway by default.</li>
+<li><strong>Uploaded files are private:</strong> the bucket is not public. A file opens only through a link that works for about a minute, made after ${product} has checked that the person may see it.</li>
 <li><strong>Signed records can’t be edited:</strong> the database refuses changes to agreement revisions, signatures and the activity log, except the scheduled retention deletion.</li>
 </ul>
 <h2 id="retention">Retention and deletion</h2>
@@ -150,7 +152,7 @@ ${pdf('entrisa-security.pdf')}
 <table>
 <thead><tr><th scope="col">Sub-processor</th><th scope="col">What it does</th><th scope="col">What it handles</th></tr></thead>
 <tbody>
-<tr><th scope="row">Railway</th><td>Runs the application and its database</td><td>All information ${product} holds</td></tr>
+<tr><th scope="row">Railway</th><td>Runs the application, its database and its file storage</td><td>All information ${product} holds</td></tr>
 <tr><th scope="row">Resend</th><td>Sends email: sign-in links, arrival alerts, reminders</td><td>Email addresses, names, message contents</td></tr>
 <tr><th scope="row">Stripe</th><td>Takes subscription payments</td><td>Billing details (Stripe holds card numbers)</td></tr>
 <tr><th scope="row">Cloudflare</th><td>Domain name service and network protection for entrisa.com</td><td>Network traffic, IP addresses</td></tr>
```
