# qostan.ai

Мектепке арналған жергілікті ЖИ платформасы.

**Қазіргі күйі:** дизайн прототипі және сервер дайындайтын скрипттер. Жұмыс істейтін веб-қосымша әлі жазылған жоқ.

## Құрамы

| Қалта | Ішінде |
|---|---|
| `design/` | Экран макеттері (`*.dc.html`) және олардың орналасуы (`canvas.json`) |
| `scripts/` | Windows серверін дайындайтын PowerShell скрипттері |

`*.dc.html` файлдары Claude Design форматында. Олар браузерде тікелей ашылмайды: оларды көрсететін орта (`support.js`) бұл репозиторийге кірмейді.

Негізгі экрандар: `Login`, `Main`, `Chat`, `Agents`, `Skills`, `Projects`, `Settings`, `Teacher`, `Tutor`, `Olymp`, `ClassTutor`, `Admin`, `Mobile*`.

## Серверді іске қосу

Керегі: Windows 10/11, [Ollama](https://ollama.com), Docker Desktop.

PowerShell-ді әкімші ретінде ашып, репозиторий қалтасынан:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-llm.ps1 -Ip <сервердің IP мекенжайы>
powershell -ExecutionPolicy Bypass -File scripts\server-prep.ps1 -Ip <сервердің IP мекенжайы>
```

- `setup-llm.ps1`: Ollama-ны жергілікті желіге ашады, `qwen3.5:9b` моделін жүктейді, Open WebUI-ді 3000-портта қосады.
- `server-prep.ps1`: ұйқы режимін өшіреді, Windows Update қайта қосу уақытын шектейді, сервер күйін тексереді.

## Қауіпсіздік

- Ollama порты (11434) пароль сұрамайды. Оқушыларға ашпас бұрын оны брандмауэрде жабыңыз.
- Пароль, API кілті және оқушылардың жеке деректерін репозиторийге салмаңыз.
