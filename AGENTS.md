## Cursor Cloud – udvikling og preview

### Start dev-server
```bash
npm run dev
```

Serveren kører på **port 8765** og lytter på `0.0.0.0`.

### Live preview i Cursor
1. Åbn denne cloud agent i **Agents Window** (Cursor desktop).
2. Klik på **stik-ikonet** (Ports) øverst til højre i agent-panelet.
3. Vælg port **8765** → **Open in Browser** for indbygget preview.
4. Alternativt: gå til `http://localhost:8765/` i din browser (port forwarding sker automatisk).

### Sider
| Side | URL |
|------|-----|
| Forside | http://localhost:8765/ |
| Køb motorcykel | http://localhost:8765/koeb-motorcykel.html |
| Adminpanel | http://localhost:8765/admin |

Admin-adgangskode (dev): se `.env.example` (`ADMIN_PASSWORD`).

### Live reload
I development genindlæses HTML/CSS/JS automatisk i browseren ved filændringer. API- og serverændringer genstarter Node via nodemon.

### Commit og push
Ændringer kan committes og pushes direkte fra Cursor:
1. Lav ændringer i filerne.
2. Brug Source Control-panelet til commit.
3. Push til GitHub – Netlify deployer automatisk fra `main`.
