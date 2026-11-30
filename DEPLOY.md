# Deploying TruthRadar on Oracle Cloud (Always Free)

You end up with TruthRadar running 24/7 at `https://<your-name>.duckdns.org`, with free HTTPS, automatic
restarts and one-command updates. Cost: $0. Total time: about 30–45 minutes.

What runs on the server:
- **Node.js 24** running the app as a background service (`truthradar`) that restarts itself if it crashes or the server reboots.
- **Caddy** in front: it gets and renews the HTTPS certificate automatically, and passes the live progress of each check straight through.
- The app only listens on `127.0.0.1`, so visitors can reach it only through Caddy.

---

## Step 1: Create an Oracle Cloud account (10 min)

1. Go to **https://signup.cloud.oracle.com** and sign up.
2. **Home region:** pick one near you and your visitors. You **can't change it later**, and Always Free VMs only run in your home region.
3. Oracle asks for a card to verify your identity. Always Free resources are **never charged**; it may show a temporary ~$1 hold.
4. Wait for the "Your account is ready" email. This can take from a few minutes to a few hours.

## Step 2: Create the virtual machine (10 min)

1. Sign in at **https://cloud.oracle.com** and open **☰ menu → Compute → Instances → Create instance**.
2. **Name:** `truthradar`.
3. **Image and shape** → **Edit**:
   - **Image:** click *Change image* → **Canonical Ubuntu** → **24.04** (22.04 also works).
   - **Shape:** click *Change shape* → **Ampere** → **VM.Standard.A1.Flex**. Set **4 OCPUs** and **24 GB** memory. Check that it shows the **"Always Free-eligible"** label.
4. **Networking:** keep the defaults (create a new virtual cloud network and subnet). Make sure **"Assign a public IPv4 address"** is on.
5. **Add SSH keys:** choose **"Generate a key pair for me"** and click **Save private key**. Keep that `.key` file safe: it's the only way into your server.
6. Click **Create**. When the status turns green (**Running**), copy the **Public IP address** from the instance page.

> **"Out of capacity" error?** Free ARM machines are popular. Try another **Availability domain** in the
> Placement section, try again at a different time of day, or use fewer resources (2 OCPU / 12 GB is plenty).
> If you must, the **VM.Standard.E2.1.Micro** (AMD, always free) shape also works: the setup script adds swap
> memory automatically, but checks will be slower.

## Step 3: Open the web ports in Oracle's network firewall (3 min)

Oracle blocks all traffic except SSH by default, at two levels. The setup script opens the server's own
firewall; you open the cloud one here:

1. On the instance page, click the **Subnet** link (under *Primary VNIC*) → then the **Default Security List**.
2. Click **Add Ingress Rules** and add a rule:
   - **Source CIDR:** `0.0.0.0/0`
   - **IP Protocol:** TCP
   - **Destination Port Range:** `80,443`
3. Click **Add Ingress Rules** to save.

## Step 4: Get a free domain name (3 min)

HTTPS needs a domain name. DuckDNS gives you one for free:

1. Go to **https://www.duckdns.org** and sign in (with Google, GitHub or similar).
2. Type a name, for example `truthradar`, and click **add domain**. You get `truthradar.duckdns.org`.
3. In the **current ip** box next to it, paste your server's **public IP** from step 2 and click **update ip**.

(If you own a domain already, add an **A record** pointing to the server's IP instead.)

## Step 5: Connect to the server (2 min)

On Windows, open **PowerShell** and run (use your own key file path and IP):

```powershell
ssh -i "$HOME\Downloads\ssh-key-2026-11-30.key" ubuntu@<PUBLIC_IP>
```

Type `yes` the first time. If Windows complains that the key's permissions are "too open", run this once and try again:

```powershell
icacls "$HOME\Downloads\ssh-key-2026-11-30.key" /inheritance:r /grant:r "$($env:USERNAME):R"
```

You're in when the prompt looks like `ubuntu@truthradar:~$`.

## Step 6: Run the setup script (10–15 min)

On the server, run (with your own domain):

```bash
curl -fsSL https://raw.githubusercontent.com/krishmm02/FactChecker/main/deploy/setup.sh -o setup.sh
bash setup.sh truthradar.duckdns.org
```

It runs 8 steps and ends with **"TruthRadar is live at https://truthradar.duckdns.org"**. Open that link. 🎉

## Step 7: Add your API keys (2 min)

```bash
sudo nano /etc/truthradar.env
```

Paste your key after `GOOGLE_FACTCHECK_API_KEY=` (and `GEMINI_API_KEY=` if you have one), then save with
**Ctrl+O**, **Enter**, **Ctrl+X**, and restart:

```bash
sudo systemctl restart truthradar
```

The keys stay on the server only; they're never in the GitHub repo.

---

## Everyday commands

| What | Command |
|---|---|
| Deploy the latest code from GitHub | `bash /opt/truthradar/deploy/update.sh` |
| Is it running? | `systemctl status truthradar` |
| Live logs (Ctrl+C to stop) | `sudo journalctl -u truthradar -f` |
| Restart | `sudo systemctl restart truthradar` |
| Change settings or keys | `sudo nano /etc/truthradar.env`, then restart |
| Health check | `curl http://127.0.0.1:3000/healthz` |

**Settings** in `/etc/truthradar.env`: `MAX_CONCURRENT` (checks that run at once; the setup picks one less
than your CPU count), `MAX_QUEUE` (waiting checks, default 20) and `PER_IP_HOUR` (checks per visitor per
hour, default 15).

## Troubleshooting

- **The site doesn't load.** Check, in order: the DuckDNS IP matches your server (`getent hosts <domain>` on the server); the step 3 ingress rule exists; Caddy is happy (`sudo journalctl -u caddy -n 50 --no-pager`).
- **"502 Bad Gateway".** The app is down or still starting: `sudo journalctl -u truthradar -n 50 --no-pager`.
- **Certificate errors.** Caddy can only get a certificate once the domain points to the server and ports 80/443 are open. Fix those, then `sudo systemctl restart caddy`.
- **Oracle reclaimed the VM.** Oracle may reclaim Always Free instances that sit almost idle (very low CPU) for 7 days. Real visitors prevent that; upgrading the account to "Pay As You Go" (still $0 for free-tier resources) removes the risk entirely.
