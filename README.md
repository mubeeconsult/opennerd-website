# OpenNerd website

The website for **OpenNerd**, a tech school in Ghana teaching software engineering, digital marketing and coding for kids, live online. Plain HTML, CSS and JavaScript, plus a small Node.js server that saves enquiry-form submissions.

## Run it on your Windows PC

### 1. Install two free programs (once)

1. **Python:** go to https://www.python.org/downloads/ and click **Download Python**. Open the file. **Tick "Add python.exe to PATH"**, then click **Install Now**.
2. **Node.js:** go to https://nodejs.org/ and click **LTS**. Open the file and click **Next** until it finishes.
3. **Restart your PC.**

### 2. Get the project

1. On this GitHub page, click the green **Code** button, then **Download ZIP**.
2. Right-click the ZIP, click **Extract All...**, then **Extract**.
3. Open the extracted folder until you see `src`, `dist`, `tools`, `backend` and `site.config.json`. This is **the project folder**.

### 3. Open a Command Prompt there

1. In the project folder, click the address bar at the top, type `cmd` and press **Enter**.
2. A black window opens. Type each command below into it and press **Enter**.

### 4. Install and build (once)

```
python -m pip install -r tools/requirements.txt
python tools/seo.py
python tools/check.py
```

You should see `built 7 pages | PRE-LAUNCH` and then `0 FAIL`. "PRE-LAUNCH" and one WARN are normal.

If `python` is not recognized, use `py` instead. If that fails too, reinstall Python with the PATH box ticked and restart.

### 5. Start the website

Open cmd from this path: C:\opennerd-website\backend\server

Paste this to get a secret long password in the cmd at cd backend\server: node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"

```
set ADMIN_TOKEN=pick-a-secret-password-16-or-more-characters
node server.js
```

Open **http://localhost:3000** in your browser. Leave the black window open while you use the site.

(Pages only, without the form: run `python -m http.server 8000 --directory dist` from the project folder and open http://localhost:8000.)

### 6. Test the enquiry form

1. Go to **http://localhost:3000/apply**, fill in test details and submit.
2. To see it, go to **http://localhost:3000/admin/enquiries?format=csv**. Type any user name (like `admin`) and your `ADMIN_TOKEN` password. A spreadsheet downloads.

### 7. Stop it

Click the black window, press **Ctrl + C**, then close it.

### Start it again later

Open a Command Prompt in the project folder and run the three commands from step 5.

### Change something

Edit the files in `src` (pages, CSS, images), `site.config.json` (phone, email, social links) or `tools/course_pages.py` (course pages). Stop the server, go back to the project folder (`cd ..\..`), run `python tools/seo.py`, start the server again and press **Ctrl + F5** in the browser. Never edit the `dist` folder: it is rebuilt every time.

## If something goes wrong

| Problem                                             | Fix                                                                                                                                          |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `python` or `node` is not recognized                | Reinstall it (Python: tick the PATH box), then restart your PC.                                                                              |
| `No module named 'bs4'`                             | Run the `pip install` command in step 4 again.                                                                                               |
| `can't open file tools/seo.py`                      | You are in the wrong folder. Open a new Command Prompt in the project folder (step 3).                                                       |
| `EADDRINUSE`                                        | The server is already running in another black window. Close it and try again.                                                               |
| Admin page shows `not_found`, or `set` does nothing | Run the `set ADMIN_TOKEN=...` line again in the **same** window before `node server.js`. In PowerShell use `$env:ADMIN_TOKEN="..."` instead. |
| Page looks old                                      | Run `python tools/seo.py`, then press **Ctrl + F5**.                                                                                         |

**Mac / Linux:** use `python3` instead of `python`, `/` instead of `\`, and start the server with `ADMIN_TOKEN=your-secret node server.js`.

## Project map

| Folder / file      | What it is                                                               |
| ------------------ | ------------------------------------------------------------------------ |
| `src/`             | Everything you edit (pages, CSS, JS, images, fonts)                      |
| `dist/`            | The finished site, generated by `tools/seo.py`                           |
| `backend/server/`  | Node server that saves enquiries and serves `dist/` (tests: `npm test`)  |
| `tools/`           | `seo.py` (build), `check.py` (audit), `course_pages.py` (course content) |
| `site.config.json` | Business details, links and the launch switch                            |

The site ships in **pre-launch mode** (hidden from search engines). To go live, see [`LAUNCH.md`](LAUNCH.md) and [`backend/server/SETUP.md`](backend/server/SETUP.md).
