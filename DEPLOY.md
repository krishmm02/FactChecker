# Deploying TruthRadar on Oracle Cloud (Always Free)

You end up with TruthRadar running 24/7 at `https://<your-name>.duckdns.org`, with free HTTPS, automatic
restarts and one-command updates. Cost: $0. Total time: about 30–45 minutes.

What runs on the server:
- **Redis** (local only) caching verdicts, searches, articles and sentence scores, so a repeated or reworded claim answers in about 2 seconds.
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
> If every domain is full, see below: go live on the free Micro machine now and let it fetch the A1 for you.

### Getting an A1 machine when it keeps saying "Out of capacity"

**A. Upgrade to Pay As You Go, with a $1 safety alert (5 min).** Upgraded accounts get priority for A1
capacity, and you still pay **$0** as long as you only use Always Free resources (Ampere A1 up to 4 OCPU /
24 GB in total, up to 2 E2.1.Micro VMs, 200 GB of disk in total).
1. **☰ → Billing & Cost Management → Upgrade and Manage Payment → Upgrade to Pay As You Go.** Oracle may place a temporary authorization on your card; it's released afterwards.
2. Set the alert: **☰ → Billing & Cost Management → Budgets → Create Budget**:
   - **Name:** `safety`, **Compartment:** your root compartment, **Monthly budget amount:** `1`
   - **Budget alert rule:** Type **Actual Spend**, Threshold metric **Percentage of budget**, Threshold **1** (emails you at the first cent), plus your email.
3. Wait for the upgrade email, then try **Create instance** again with the A1 shape. Often that's enough.

**B. Still "Out of capacity" everywhere? Go live on the Micro now, and let it fetch the A1 for you.**

1. **Create a Micro instance instead** (always free, available almost everywhere): same settings as above, but
   **Shape → Change shape → Specialty and previous generation → VM.Standard.E2.1.Micro** (1 OCPU, 1 GB). Then do
   steps 3–7 below with it, and the site is live. Checks are slower on 1 GB, and the setup script adds swap automatically.
2. **On that server, start the A1 retry loop.** It runs on the server, so your laptop can be off. Connect with `ssh`
   (step 5), then:
   ```bash
   sudo apt-get install -y jq
   bash -c "$(curl -fsSL https://raw.githubusercontent.com/oracle/oci-cli/master/scripts/install/install.sh)" -- --accept-all-defaults
   exec -l $SHELL          # reload the shell so the `oci` command is found
   oci setup config
   ```
   `oci setup config` asks for:
   - **Location:** press Enter.
   - **User OCID:** profile icon (top right) → **My profile** → OCID → **Copy**.
   - **Tenancy OCID:** profile icon → **Tenancy: <name>** → OCID → **Copy**.
   - **Region:** type the number of your home region.
   - **Generate a new API signing RSA key pair?** `Y`. Then press Enter for every other question (no passphrase).
3. **Give that key access:** run `cat ~/.oci/oci_api_key_public.pem`, copy everything it prints (including the
   BEGIN/END lines), then in the console: profile icon → **My profile → API keys → Add API key → Paste a public key**
   → paste → **Add**.
4. **Test:** `oci iam region list --output table` should print a table of regions.
5. **Start the loop in the background:**
   ```bash
   curl -fsSL https://raw.githubusercontent.com/krishmm02/FactChecker/main/deploy/oci-grab-a1.sh -o ~/oci-grab-a1.sh
   nohup bash ~/oci-grab-a1.sh > ~/grab.log 2>&1 &
   tail -f ~/grab.log      # watch it; Ctrl+C stops watching, the loop keeps going
   ```
   You can log out; it keeps trying every minute (4/24, then 2/12, then 1/6, in every availability domain). Check on
   it any time with `tail ~/grab.log`. When it succeeds, the log says **"Your A1 machine is running. Public IP: …"**,
   and the new machine also appears under **Compute → Instances** as `truthradar-a1`. It uses the same SSH key as the Micro.
   - *Optional phone alert:* install the free **ntfy** app, subscribe to a hard-to-guess topic name, and start the
     loop with `NOTIFY_URL=https://ntfy.sh/<that-topic> nohup bash ~/oci-grab-a1.sh > ~/grab.log 2>&1 &`.

(The same loop exists for Windows as `deploy\oci-grab-a1.ps1`, which runs on your PC while it's on. It needs the
OCI CLI installed and configured on Windows as above, and creates its own key at `C:\Users\<you>\.ssh\truthradar`.)

### Moving from the Micro to the A1 machine

1. **Allow web traffic:** the A1 is in the same subnet, so the step 3 rule already covers it.
2. **Point the domain at it:** on duckdns.org, put the A1's IP in **current ip** → **update ip**. Wait 1–2 minutes.
3. **Connect to the A1** (same key as the Micro): `ssh -i "C:\Users\<you>\.ssh\truthradar.key" ubuntu@<A1_IP>`
4. **Run step 6** (the setup script) on it, with the same domain. Then **step 7**: copy your keys into its `/etc/truthradar.env`.
5. Open the site and check it works. Then in the console, open the **Micro** instance → **More actions → Terminate**
   (tick *permanently delete the boot volume*). Do this only after the A1 works.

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

It runs 9 steps and ends with **"TruthRadar is live at https://truthradar.duckdns.org"**. Open that link. 🎉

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
| Health check (also shows the cache) | `curl http://127.0.0.1:3000/healthz` |
| Clear the cache | `redis-cli --scan --pattern 'tr:*' \| xargs -r redis-cli del` |

**Settings** in `/etc/truthradar.env`: `MAX_CONCURRENT` (checks that run at once; the setup picks one less
than your CPU count), `MAX_QUEUE` (waiting checks, default 20) and `PER_IP_HOUR` (checks per visitor per
hour, default 15) and `CACHE_TTL_SCALE` (how long verdicts are reused; 2 doubles it).

## Troubleshooting

- **The site doesn't load.** Check, in order: the DuckDNS IP matches your server (`getent hosts <domain>` on the server); the step 3 ingress rule exists; Caddy is happy (`sudo journalctl -u caddy -n 50 --no-pager`).
- **"502 Bad Gateway".** The app is down or still starting: `sudo journalctl -u truthradar -n 50 --no-pager`.
- **Certificate errors.** Caddy can only get a certificate once the domain points to the server and ports 80/443 are open. Fix those, then `sudo systemctl restart caddy`.
- **Oracle reclaimed the VM.** Oracle may reclaim Always Free instances that sit almost idle (very low CPU) for 7 days. Real visitors prevent that; upgrading the account to "Pay As You Go" (still $0 for free-tier resources) removes the risk entirely.
