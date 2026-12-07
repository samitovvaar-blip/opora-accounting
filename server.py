#!/usr/bin/env python3
"""Local OPORA Accounting server and a credential-safe 1C OData gateway."""

from __future__ import annotations

import base64
import imaplib
import ipaddress
import json
import re
import os
import secrets
import shutil
import socket
import ssl
import subprocess
import threading
import time
from datetime import datetime, timedelta, timezone
import urllib.error
import urllib.parse
import urllib.request
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from xml.etree import ElementTree


ROOT = Path(__file__).resolve().parent
MAX_BODY = 64 * 1024
MAX_METADATA = 32 * 1024 * 1024
FRESH_HOSTS = {"1cfresh.com", "www.1cfresh.com"}
ACTIVE_CONNECTION: dict[str, str] = {}
CONNECTION_LOCK = threading.RLock()
CHECK_INTERVAL = 3600
SETTINGS_DIR = Path.home() / "Library" / "Application Support" / "OPORA Бухгалтерия"
CONNECTION_FILE = SETTINGS_DIR / "connection.json"
KEYCHAIN_SERVICE = "OPORA Бухгалтерия · 1С"
KEYCHAIN_ACCOUNT = "service-connection"
SBIS_FILE = SETTINGS_DIR / "sbis.json"
SBIS_KEYCHAIN_SERVICE = "OPORA Бухгалтерия · СБИС"
DIADOC_FILE = SETTINGS_DIR / "diadoc.json"
DIADOC_KEYCHAIN_SERVICE = "OPORA Бухгалтерия · Диадок"
MAIL_FILE = SETTINGS_DIR / "mail.json"
MAIL_KEYCHAIN_SERVICE = "OPORA Бухгалтерия · Почта"
OPENAI_FILE = SETTINGS_DIR / "openai.json"
OPENAI_KEYCHAIN_SERVICE = "OPORA Бухгалтерия · OpenAI"
OPENAI_KEYCHAIN_ACCOUNT = "local-api-key"
TELEGRAM_FILE = SETTINGS_DIR / "telegram.json"
TELEGRAM_HISTORY_FILE = SETTINGS_DIR / "telegram-history.json"
TELEGRAM_KEYCHAIN_SERVICE = "OPORA Бухгалтерия · Telegram"
TELEGRAM_LOCK = threading.RLock()
TELEGRAM_RUNNING = False
SBIS_TYPES = {"ДокОтгрВх", "ДокОтгрИсх", "СчетВх", "СчетИсх", "АктСверкиДок"}


def sbis_settings() -> dict[str, object]:
    try:
        return json.loads(SBIS_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def diadoc_settings() -> dict[str, object]:
    try:
        return json.loads(DIADOC_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def mail_settings() -> dict[str, object]:
    try:
        value = json.loads(MAIL_FILE.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def openai_settings() -> dict[str, object]:
    try:
        value = json.loads(OPENAI_FILE.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def openai_secret(value: str = "") -> str:
    if not shutil.which("security"):
        raise ValueError("Для API-ключа нужна Связка ключей macOS.")
    command = (["security", "add-generic-password", "-U", "-s", OPENAI_KEYCHAIN_SERVICE,
                "-a", OPENAI_KEYCHAIN_ACCOUNT, "-w", value] if value else
               ["security", "find-generic-password", "-w", "-s", OPENAI_KEYCHAIN_SERVICE,
                "-a", OPENAI_KEYCHAIN_ACCOUNT])
    result = subprocess.run(command, capture_output=True, text=True, check=False)
    if value and result.returncode:
        raise ValueError("Не удалось сохранить API-ключ в Связке ключей.")
    return value if value else (result.stdout.rstrip("\n") if result.returncode == 0 else "")


def openai_status() -> dict[str, object]:
    settings = openai_settings()
    return {"agentId": settings.get("agentId", ""), "agentName": settings.get("agentName", ""),
            "model": settings.get("model", ""), "status": settings.get("status", "not_checked"),
            "checkedAt": settings.get("checkedAt", ""), "error": settings.get("error", ""),
            "keySaved": bool(openai_secret())}


def write_openai_status(agent_id: str, agent_name: str, model: str, status: str, error: str = "") -> None:
    SETTINGS_DIR.mkdir(parents=True, exist_ok=True)
    temp = OPENAI_FILE.with_suffix(".tmp")
    temp.write_text(json.dumps({"agentId": agent_id, "agentName": agent_name, "model": model,
                                "status": status, "checkedAt": datetime.now(timezone.utc).isoformat(),
                                "error": error}, ensure_ascii=False), encoding="utf-8")
    os.chmod(temp, 0o600)
    temp.replace(OPENAI_FILE)


def check_openai_agent(agent_id: str, api_key: str) -> dict[str, object]:
    if not re.fullmatch(r"agent_[A-Za-z0-9]{12,80}", agent_id):
        raise ValueError("Укажите ID сохранённого агента Зама.")
    if not api_key or not api_key.startswith("sk-"):
        raise ValueError("Введите API-ключ OpenAI, созданный в том же проекте, что и Зам.")
    request = urllib.request.Request(f"https://api.openai.com/v1/agents/{agent_id}",
                                     headers={"Authorization": f"Bearer {api_key}",
                                              "OpenAI-Beta": "agents=v1", "Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=20) as response:
        result = json.load(response)
    if result.get("id") != agent_id:
        raise ValueError("OpenAI вернул другого агента. Проверьте проект и ID.")
    return result


CHAT_SKILLS = {"Кэш": ROOT / "skills/cash-controller/SKILL.md",
               "Док": ROOT / "skills/doc-primary-documents/SKILL.md",
               "ЗУП": ROOT / "skills/zup-payroll-hr/SKILL.md",
               "Тэкс": ROOT / "skills/teks-tax-reporting/SKILL.md"}
NEILA_SKILL = ROOT / "skills/neila-management-accounting/SKILL.md"


def openai_chat(agent_name: str, message: str, history: list[dict[str, str]], allowed_skills: list[str]) -> str:
    if agent_name not in {"Зам", "Нейла"}:
        raise ValueError("Напишите Заму или Нейле.")
    if not message or len(message) > 4000:
        raise ValueError("Напишите поручение длиной до 4000 символов.")
    key = openai_secret()
    agent_id = str(openai_settings().get("agentId") or "")
    if not key or not agent_id:
        raise ValueError("Сначала подключите Зама в разделе «Интеграции → ИИ-команда».")
    saved = check_openai_agent(agent_id, key)
    model = str(saved.get("model") or "")
    if not model:
        raise ValueError("У сохранённого Зама не указана модель.")
    if agent_name == "Зам":
        instructions = str(saved.get("instructions") or "") or (ROOT / "skills/zam-chief-accountant/SKILL.md").read_text(encoding="utf-8")
        skills = [name for name in zam_skills_for(message) if name in allowed_skills]
        instructions += ("\n\nТы Зам — главный бухгалтер ОПОРЫ. Кэш, Док, ЗУП и Тэкс — названия твоих навыков, "
                         "а не отдельные участники чата. Нейла — финансист. "
                         "Если навык не включён в проект, не используй его. "
                         "Активные навыки этого поручения: " + (", ".join(skills) or "не определены") + ".")
        for name in skills:
            instructions += "\n\nНавык «" + name + "»:\n" + CHAT_SKILLS[name].read_text(encoding="utf-8")[:11000]
    else:
        instructions = NEILA_SKILL.read_text(encoding="utf-8")
        instructions += "\n\nТы Нейла, финансист ОПОРЫ. Задачи бухгалтерского учёта передавай Заму."
    instructions += ("\n\nТы отвечаешь в чате ОПОРЫ от имени " + agent_name +
                     ". В этом маршруте нет инструментов доступа к 1С, ЭДО и почте. "
                     "Не утверждай, что проверил документы или выполнил действие во внешней системе. "
                     "Если нужны данные, укажи их и обозначь проверку как незавершённую. "
                     "Не проси прислать пароли или API-ключи в чат. Отвечай по-русски кратко.")
    turns = []
    for item in history[-8:]:
        if not isinstance(item, dict):
            continue
        role = item.get("role")
        content = item.get("content")
        if role in {"user", "assistant"} and isinstance(content, str) and len(content) <= 4000:
            turns.append({"role": role, "content": content})
    turns.append({"role": "user", "content": message})
    data = json.dumps({"model": model, "instructions": instructions, "input": turns,
                       "max_output_tokens": 650, "store": False}, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request("https://api.openai.com/v1/responses", data=data,
                                     headers={"Authorization": f"Bearer {key}",
                                              "Content-Type": "application/json", "Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=90) as response:
        result = json.load(response)
    answer = "\n".join(part.get("text", "") for item in result.get("output", [])
                       for part in item.get("content", []) if part.get("type") == "output_text").strip()
    if not answer:
        raise ValueError("Модель не вернула текст. Повторите поручение после проверки доступа и лимита.")
    return answer


def zam_skills_for(message: str) -> list[str]:
    text = message.lower()
    if re.search(r"все\s+(?:навыки|участки)|всю\s+бухгалтерию", text):
        return list(CHAT_SKILLS)
    result = []
    if re.search(r"кэш|банк|выписк|касс|денеж|сч[её]т\s*(?:50|51|55|57)\b", text):
        result.append("Кэш")
    if re.search(r"\bдок\b|документ|первич|эдо|сбис|диадок|почт|упд|акт|сч[её]т\s*(?:60|62)\b", text):
        result.append("Док")
    if re.search(r"зуп|зарплат|кадр|сотрудник|отпуск|авансовый отч[её]т|сч[её]т\s*(?:70|71)\b", text):
        result.append("ЗУП")
    if re.search(r"тэкс|налог|декларац|отч[её]тност|фнс|ндс|сч[её]т\s*68\b", text):
        result.append("Тэкс")
    return result


def telegram_settings() -> dict[str, object]:
    try:
        value = json.loads(TELEGRAM_FILE.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def save_telegram_settings(value: dict[str, object]) -> None:
    SETTINGS_DIR.mkdir(parents=True, exist_ok=True)
    temp = TELEGRAM_FILE.with_suffix(".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    os.chmod(temp, 0o600)
    temp.replace(TELEGRAM_FILE)


def telegram_secret(value: str = "") -> str:
    if not shutil.which("security"):
        raise ValueError("Для токена Telegram нужна Связка ключей macOS.")
    command = (["security", "add-generic-password", "-U", "-s", TELEGRAM_KEYCHAIN_SERVICE,
                "-a", "bot-token", "-w", value] if value else
               ["security", "find-generic-password", "-w", "-s", TELEGRAM_KEYCHAIN_SERVICE,
                "-a", "bot-token"])
    result = subprocess.run(command, capture_output=True, text=True, check=False)
    if value and result.returncode:
        raise ValueError("Не удалось сохранить токен бота в Связке ключей.")
    return value if value else (result.stdout.rstrip("\n") if result.returncode == 0 else "")


def telegram_api(token: str, method: str, payload: dict[str, object] | None = None, timeout: int = 25) -> object:
    if not re.fullmatch(r"\d{6,12}:[A-Za-z0-9_-]{30,80}", token):
        raise ValueError("Укажите токен бота из BotFather.")
    data = json.dumps(payload or {}).encode("utf-8")
    request = urllib.request.Request(f"https://api.telegram.org/bot{token}/{method}", data=data,
                                     headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        value = json.load(response)
    if not value.get("ok"):
        raise ValueError("Telegram не подтвердил запрос бота.")
    return value.get("result")


def telegram_status() -> dict[str, object]:
    settings = telegram_settings()
    return {"connected": bool(telegram_secret()), "username": settings.get("username", ""),
            "paired": bool(settings.get("chatId")), "pairCode": settings.get("pairCode", ""),
            "mode": settings.get("mode", "Нейла"), "error": settings.get("error", "")}


def telegram_history() -> list[dict[str, str]]:
    try:
        value = json.loads(TELEGRAM_HISTORY_FILE.read_text(encoding="utf-8"))
        return value if isinstance(value, list) else []
    except (OSError, json.JSONDecodeError):
        return []


def save_telegram_history(value: list[dict[str, str]]) -> None:
    temp = TELEGRAM_HISTORY_FILE.with_suffix(".tmp")
    temp.write_text(json.dumps(value[-16:], ensure_ascii=False), encoding="utf-8")
    os.chmod(temp, 0o600)
    temp.replace(TELEGRAM_HISTORY_FILE)


def telegram_reply(token: str, chat_id: int, text: str) -> None:
    for offset in range(0, len(text), 3900):
        telegram_api(token, "sendMessage", {"chat_id": chat_id, "text": text[offset:offset + 3900]})


def telegram_poller() -> None:
    global TELEGRAM_RUNNING
    while True:
        token = telegram_secret()
        if not token:
            break
        try:
            settings = telegram_settings()
            updates = telegram_api(token, "getUpdates", {"offset": int(settings.get("offset") or 0),
                                                          "timeout": 15, "allowed_updates": ["message"]}, timeout=22)
            if settings.get("error"):
                settings["error"] = ""
                save_telegram_settings(settings)
            for update in updates:
                with TELEGRAM_LOCK:
                    settings = telegram_settings()
                    settings["offset"] = int(update["update_id"]) + 1
                    save_telegram_settings(settings)
                message = update.get("message") or {}
                chat = message.get("chat") or {}
                chat_id = chat.get("id")
                text = str(message.get("text") or "").strip()
                if chat.get("type") != "private" or not isinstance(chat_id, int) or not text:
                    continue
                if not settings.get("chatId"):
                    if text == "/start " + str(settings.get("pairCode") or "") and settings.get("pairCode"):
                        with TELEGRAM_LOCK:
                            settings["chatId"] = chat_id
                            settings["pairCode"] = ""
                            save_telegram_settings(settings)
                        telegram_reply(token, chat_id, "ОПОРА подключена. Пишите Нейле или отправьте /zam, чтобы перейти к Заму.")
                    continue
                if chat_id != settings.get("chatId"):
                    continue
                if text in {"/start", "/help"}:
                    telegram_reply(token, chat_id, "Обычное сообщение — Нейле или выбранному агенту. /zam — Зам, /neila — Нейла. Доступ к 1С и ЭДО в этом чате пока не включён.")
                    continue
                if text in {"/zam", "/neila"}:
                    settings["mode"] = "Зам" if text == "/zam" else "Нейла"
                    save_telegram_settings(settings)
                    telegram_reply(token, chat_id, f"Теперь отвечает {settings['mode']}.")
                    continue
                agent = str(settings.get("mode") or "Нейла")
                if text.startswith("/zam "):
                    agent, text = "Зам", text[5:].strip()
                elif text.startswith("/neila "):
                    agent, text = "Нейла", text[7:].strip()
                if not text:
                    continue
                try:
                    all_history = telegram_history()
                    history = [{"role": item.get("role", ""), "content": item.get("content", "")}
                               for item in all_history if item.get("agent") == agent][-8:]
                    answer = openai_chat(agent, text[:4000], history, list(CHAT_SKILLS))
                    telegram_reply(token, chat_id, f"{agent}: {answer}")
                    save_telegram_history(all_history + [{"agent": agent, "role": "user", "content": text[:4000]},
                                                        {"agent": agent, "role": "assistant", "content": answer[:4000]}])
                except urllib.error.HTTPError as error:
                    text_error = error.read(1024).decode("utf-8", errors="replace")
                    explanation = ("На API-балансе OpenAI нет средств." if "credit_balance_exhausted" in text_error else
                                   f"OpenAI вернул HTTP {error.code}.")
                    telegram_reply(token, chat_id, f"Задача не выполнена. {explanation}")
                except (ValueError, urllib.error.URLError, TimeoutError):
                    telegram_reply(token, chat_id, "Задача не выполнена: нет связи с ИИ. Проверьте подключение в ОПОРЕ.")
        except urllib.error.HTTPError as error:
            settings = telegram_settings()
            settings["error"] = ("Бот уже получает сообщения в другом приложении." if error.code == 409 else
                                 f"Telegram вернул HTTP {error.code}.")
            save_telegram_settings(settings)
            time.sleep(10)
        except Exception:
            time.sleep(5)
    TELEGRAM_RUNNING = False


def start_telegram_poller() -> None:
    global TELEGRAM_RUNNING
    with TELEGRAM_LOCK:
        if TELEGRAM_RUNNING or not telegram_secret():
            return
        TELEGRAM_RUNNING = True
        threading.Thread(target=telegram_poller, daemon=True).start()


def mail_project_id(raw: object) -> str:
    value = str(raw or "")
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", value):
        raise ValueError("Выберите проект клиента.")
    return value


def mail_secret(project_id: str, value: str = "") -> str:
    if not shutil.which("security"):
        raise ValueError("Для почты нужна Связка ключей macOS.")
    command = (["security", "add-generic-password", "-U", "-s", MAIL_KEYCHAIN_SERVICE,
                "-a", project_id, "-w", value] if value else
               ["security", "find-generic-password", "-w", "-s", MAIL_KEYCHAIN_SERVICE, "-a", project_id])
    result = subprocess.run(command, capture_output=True, text=True, check=False)
    if value and result.returncode:
        raise ValueError("Не удалось сохранить пароль приложения в Связке ключей.")
    return value if value else (result.stdout.rstrip("\n") if result.returncode == 0 else "")


def mail_status(project_id: str) -> dict[str, object]:
    settings = mail_settings().get(project_id, {})
    return {"projectId": project_id, "provider": settings.get("provider", ""),
            "address": settings.get("address", ""), "status": settings.get("status", "not_checked"),
            "checkedAt": settings.get("checkedAt", ""), "error": settings.get("error", ""),
            "passwordSaved": bool(mail_secret(project_id))}


def write_mail_status(project_id: str, provider: str, address: str, status: str, error: str = "") -> None:
    settings = mail_settings()
    settings[project_id] = {"provider": provider, "address": address, "status": status,
                            "checkedAt": datetime.now(timezone.utc).isoformat(), "error": error}
    SETTINGS_DIR.mkdir(parents=True, exist_ok=True)
    temp = MAIL_FILE.with_suffix(".tmp")
    temp.write_text(json.dumps(settings, ensure_ascii=False), encoding="utf-8")
    os.chmod(temp, 0o600)
    temp.replace(MAIL_FILE)


def check_mail(provider: str, address: str, password: str) -> None:
    hosts = {"yandex": "imap.yandex.ru", "gmail": "imap.gmail.com"}
    if provider not in hosts or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", address):
        raise ValueError("Выберите Яндекс или Gmail и укажите адрес почты.")
    if not password:
        raise ValueError("Введите пароль приложения почты.")
    with imaplib.IMAP4_SSL(hosts[provider], 993, timeout=20) as mailbox:
        mailbox.login(address, password)
        status, _ = mailbox.select("INBOX", readonly=True)
        if status != "OK":
            raise ValueError("Папка входящих писем недоступна.")


def diadoc_secret(account: str, value: str = "") -> str:
    if not shutil.which("security"):
        raise ValueError("Для ключей Диадока нужна Связка ключей macOS.")
    command = (["security", "add-generic-password", "-U", "-s", DIADOC_KEYCHAIN_SERVICE,
                "-a", account, "-w", value] if value else
               ["security", "find-generic-password", "-w", "-s", DIADOC_KEYCHAIN_SERVICE, "-a", account])
    result = subprocess.run(command, capture_output=True, text=True, check=False)
    if value and result.returncode:
        raise ValueError("Не удалось сохранить ключ Диадока в Связке ключей.")
    return value if value else (result.stdout.rstrip("\n") if result.returncode == 0 else "")


def diadoc_status() -> dict[str, object]:
    settings = diadoc_settings()
    return {"clientId": settings.get("clientId", ""), "status": settings.get("status", "not_checked"),
            "checkedAt": settings.get("checkedAt", ""), "error": settings.get("error", ""),
            "organizations": settings.get("organizations", []),
            "keysSaved": bool(diadoc_secret("client-secret") and diadoc_secret("refresh-token"))}


def write_diadoc_status(client_id: str, status: str, error: str = "", organizations: list | None = None) -> None:
    SETTINGS_DIR.mkdir(parents=True, exist_ok=True)
    settings = {"clientId": client_id, "status": status, "checkedAt": datetime.now(timezone.utc).isoformat(),
                "error": error, "organizations": organizations if organizations is not None else diadoc_settings().get("organizations", [])}
    temp = DIADOC_FILE.with_suffix(".tmp")
    temp.write_text(json.dumps(settings, ensure_ascii=False), encoding="utf-8")
    os.chmod(temp, 0o600)
    temp.replace(DIADOC_FILE)


def check_diadoc(client_id: str, client_secret: str, refresh_token: str) -> list[dict[str, str]]:
    data = urllib.parse.urlencode({"grant_type": "refresh_token", "client_id": client_id,
                                   "client_secret": client_secret, "refresh_token": refresh_token}).encode()
    request = urllib.request.Request("https://identity.kontur.ru/connect/token", data=data,
                                     headers={"Content-Type": "application/x-www-form-urlencoded"}, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            token = json.load(response)
    except urllib.error.HTTPError as error:
        try:
            reason = json.loads(error.read(4096)).get("error", "")
        except (ValueError, UnicodeDecodeError):
            reason = ""
        if reason == "invalid_client":
            raise ValueError("Диадок отклонил Client ID или API-ключ приложения. Сверьте их в Кабинете интегратора.") from None
        if reason == "invalid_grant":
            raise ValueError("Диадок отклонил Refresh Token. Выпустите новый токен для этого приложения и пользователя.") from None
        raise ValueError(f"Не удалось получить токен Диадока (HTTP {error.code}, {reason or 'ошибка авторизации'}).") from None
    access_token = token.get("access_token")
    rotated = token.get("refresh_token")
    if not access_token or not rotated:
        raise ValueError("Диадок не выдал новые токены. Проверьте права приложения.")
    # Refresh token одноразовый: сохранить новый до следующего запроса API.
    diadoc_secret("refresh-token", rotated)
    request = urllib.request.Request("https://diadoc-api.kontur.ru/GetMyOrganizations",
                                     headers={"Authorization": f"Bearer {access_token}", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            result = json.load(response)
    except urllib.error.HTTPError as error:
        raise ValueError(f"Авторизация прошла, но Диадок отклонил чтение организаций (HTTP {error.code}). Проверьте право Diadoc.PublicAPI и доступ пользователя к ящику.") from None
    entries = result.get("Organizations", []) if isinstance(result, dict) else result
    return [{"name": str(item.get("FullName") or item.get("ShortName") or item.get("Name") or "Организация"),
             "boxId": str(item.get("Boxes", [{}])[0].get("BoxId", "")) if item.get("Boxes") else ""}
            for item in entries if isinstance(item, dict)]


def sbis_secret(account: str, value: str = "") -> str:
    if not shutil.which("security"):
        raise ValueError("Для ключей СБИС нужна Связка ключей macOS.")
    if value:
        result = subprocess.run(["security", "add-generic-password", "-U", "-s", SBIS_KEYCHAIN_SERVICE,
                                 "-a", account, "-w", value], capture_output=True, text=True, check=False)
        if result.returncode:
            raise ValueError("Не удалось сохранить ключ СБИС в Связке ключей.")
        return value
    result = subprocess.run(["security", "find-generic-password", "-w", "-s", SBIS_KEYCHAIN_SERVICE,
                             "-a", account], capture_output=True, text=True, check=False)
    return result.stdout.rstrip("\n") if result.returncode == 0 else ""


def sbis_status() -> dict[str, object]:
    settings = sbis_settings()
    return {"clientId": settings.get("clientId", ""), "status": settings.get("status", "not_checked"),
            "checkedAt": settings.get("checkedAt", ""), "error": settings.get("error", ""),
            "keysSaved": bool(sbis_secret("app-secret") and sbis_secret("service-key"))}


def write_sbis_status(client_id: str, status: str, error: str = "") -> None:
    SETTINGS_DIR.mkdir(parents=True, exist_ok=True)
    temp = SBIS_FILE.with_suffix(".tmp")
    temp.write_text(json.dumps({"clientId": client_id, "status": status,
                                "checkedAt": datetime.now(timezone.utc).isoformat(),
                                "error": error}, ensure_ascii=False), encoding="utf-8")
    os.chmod(temp, 0o600)
    temp.replace(SBIS_FILE)


def sbis_token(client_id: str, app_secret: str, service_key: str) -> str:
    body = json.dumps({"app_client_id": client_id, "app_secret": app_secret,
                       "secret_key": service_key}).encode("utf-8")
    request = urllib.request.Request("https://online.sbis.ru/oauth/service/", data=body,
                                     headers={"Content-Type": "application/json", "Accept": "application/json"})
    with urllib.request.urlopen(request, timeout=20, context=ssl.create_default_context()) as response:
        result = json.loads(response.read(MAX_BODY))
    token = result.get("token")
    if not isinstance(token, str) or not token:
        raise ValueError("СБИС не выдал токен. Проверьте ключи и права приложения.")
    return token


def sbis_documents(token: str, doc_type: str, direction: str) -> list[dict[str, str]]:
    if doc_type not in SBIS_TYPES or direction not in {"Входящий", "Исходящий"}:
        raise ValueError("Некорректный фильтр документов СБИС.")
    query = {"jsonrpc": "2.0", "method": "СБИС.СписокДокументов", "params": {"Фильтр": {
        "Тип": doc_type, "Направление": direction,
        "Навигация": {"РазмерСтраницы": "20", "Страница": "0"}}}, "id": 1}
    request = urllib.request.Request("https://online.sbis.ru/service/?srv=1",
                                     data=json.dumps(query, ensure_ascii=False).encode("utf-8"),
                                     headers={"Content-Type": "application/json-rpc; charset=utf-8",
                                              "X-SBISAccessToken": token})
    with urllib.request.urlopen(request, timeout=25, context=ssl.create_default_context()) as response:
        result = json.loads(response.read(2 * 1024 * 1024))
    if result.get("error"):
        raise ValueError("СБИС отклонил запрос списка документов. Проверьте права API ЭДО.")
    rows = result.get("result", {}).get("Документ", [])
    if not isinstance(rows, list):
        raise ValueError("СБИС вернул неожиданный формат списка документов.")
    return [{key: str(row.get(key, "")) for key in ("Идентификатор", "Дата", "Номер", "Сумма", "Название", "Тип", "Направление")}
            for row in rows if isinstance(row, dict)]


def is_private_host(hostname: str) -> bool:
    if hostname in {"localhost", "127.0.0.1", "::1"}:
        return True
    try:
        addresses = {item[4][0] for item in socket.getaddrinfo(hostname, None)}
    except socket.gaierror:
        return False
    return bool(addresses) and all(ipaddress.ip_address(address).is_private for address in addresses)


def normalize_odata_url(raw_url: str, kind: str) -> str:
    url = raw_url.strip().rstrip("/")
    if not url:
        raise ValueError("Укажите адрес приложения 1С.")
    parsed = urllib.parse.urlsplit(url)
    if parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise ValueError("Укажите чистый адрес приложения без логина, параметров и фрагмента.")
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        raise ValueError("Адрес должен начинаться с http:// или https://.")
    hostname = parsed.hostname.lower()
    if kind == "fresh":
        is_fresh_host = hostname in FRESH_HOSTS or hostname.endswith(".1cfresh.com")
        if parsed.scheme != "https" or not is_fresh_host:
            raise ValueError("Для 1С:Фреш ожидается HTTPS-адрес на 1cfresh.com.")
        if not parsed.path.startswith("/a/"):
            raise ValueError("Скопируйте адрес приложения 1С:Фреш из адресной строки.")
        # Адрес, скопированный из браузера, обычно заканчивается языковым
        # сегментом /ru. OData публикуется на уровне самого приложения.
        path_parts = [part for part in parsed.path.split("/") if part]
        if path_parts and len(path_parts[-1]) == 2 and path_parts[-1].isalpha():
            path_parts.pop()
            url = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, "/" + "/".join(path_parts), "", ""))
    elif kind == "local":
        if not is_private_host(hostname):
            raise ValueError("Для локальной базы укажите адрес в локальной сети.")
    else:
        raise ValueError("Неизвестный тип подключения.")
    suffix = "/odata/standard.odata"
    return url if url.endswith(suffix) else url + suffix


def connection_settings() -> dict[str, object]:
    try:
        return json.loads(CONNECTION_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def write_connection_settings(settings: dict[str, object]) -> None:
    SETTINGS_DIR.mkdir(parents=True, exist_ok=True)
    temp = CONNECTION_FILE.with_suffix(".tmp")
    temp.write_text(json.dumps(settings, ensure_ascii=False), encoding="utf-8")
    os.chmod(temp, 0o600)
    temp.replace(CONNECTION_FILE)
    os.chmod(CONNECTION_FILE, 0o600)


def save_password(password: str) -> None:
    if not shutil.which("security"):
        raise ValueError("Сохранение пароля доступно только через Связку ключей macOS.")
    result = subprocess.run(
        ["security", "add-generic-password", "-U", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT, "-w", password],
        capture_output=True, text=True, check=False,
    )
    if result.returncode:
        raise ValueError("Не удалось сохранить пароль в Связке ключей macOS.")


def saved_password() -> str:
    if not shutil.which("security"):
        return ""
    result = subprocess.run(
        ["security", "find-generic-password", "-w", "-s", KEYCHAIN_SERVICE, "-a", KEYCHAIN_ACCOUNT],
        capture_output=True, text=True, check=False,
    )
    return result.stdout.rstrip("\n") if result.returncode == 0 else ""


def public_connection_status() -> dict[str, object]:
    settings = connection_settings()
    return {
        "saved": bool(settings.get("url") and settings.get("username")),
        "kind": settings.get("kind", "fresh"),
        "url": settings.get("url", ""),
        "username": settings.get("username", ""),
        "passwordSaved": bool(saved_password()),
        "status": settings.get("status", "not_checked"),
        "checkedAt": settings.get("checkedAt", ""),
        "error": settings.get("error", ""),
        "checkIntervalSeconds": CHECK_INTERVAL,
        "serviceRunning": True,
    }


def save_connection_profile(kind: str, url: str, username: str, status: str, error: str = "") -> None:
    from datetime import datetime, timezone
    write_connection_settings({
        "kind": kind,
        "url": url,
        "username": username,
        "status": status,
        "checkedAt": datetime.now(timezone.utc).isoformat(),
        "error": error,
    })


def check_saved_connection() -> dict[str, str]:
    """Re-authenticate; a historical successful status is never a live session."""
    with CONNECTION_LOCK:
        profile = connection_settings()
        kind = str(profile.get("kind", "fresh"))
        url = str(profile.get("url", ""))
        username = str(profile.get("username", ""))
        try:
            password = saved_password()
            if not url or not username or not password:
                raise ValueError("Сохраните подключение и пароль 1С в настройках рабочего сервиса.")
            odata_url = normalize_odata_url(url, kind)
            token = base64.b64encode(f"{username}:{password}".encode()).decode()
            request = urllib.request.Request(odata_url + "/$metadata", headers={"Authorization": "Basic " + token})
            with urllib.request.urlopen(request, timeout=30, context=ssl.create_default_context()) as response:
                inspect_metadata(response.read(MAX_METADATA), response.headers.get_content_type(), response.geturl())
            ACTIVE_CONNECTION.clear()
            ACTIVE_CONNECTION.update(odataUrl=odata_url, token=token)
            save_connection_profile(kind, url, username, "connected")
            return dict(ACTIVE_CONNECTION)
        except Exception as error:
            ACTIVE_CONNECTION.clear()
            message = (f"1С вернула HTTP {error.code}. Проверьте доступ OData." if isinstance(error, urllib.error.HTTPError)
                       else str(error) if isinstance(error, ValueError)
                       else "Нет связи с 1С. Проверьте сеть и доступность базы.")
            save_connection_profile(kind, url, username, "error", message)
            raise ValueError(message) from error


def connection_monitor() -> None:
    while True:
        try:
            check_saved_connection()
        except Exception:
            pass  # The public status contains the actionable error, never credentials.
        threading.Event().wait(CHECK_INTERVAL)


def inspect_metadata(xml_bytes: bytes, content_type: str = "", final_url: str = "") -> dict[str, object]:
    preview = xml_bytes.lstrip()[:240].lower()
    if preview.startswith(b"<!doctype html") or preview.startswith(b"<html"):
        raise ValueError(
            "1С вернула HTML-страницу вместо OData metadata. "
            "Адрес верный, но настройка автоматического REST-сервиса ещё не сохранена "
            "или введён пароль не от пользователя OData. "
            f"Тип ответа: {content_type or 'не указан'}; адрес ответа: {final_url or 'не указан'}."
        )
    try:
        root = ElementTree.fromstring(xml_bytes)
    except ElementTree.ParseError as error:
        excerpt = " ".join(
            xml_bytes[:300].decode("utf-8", errors="replace").replace("\n", " ").split()
        )
        raise ValueError(
            "1С вернула некорректный XML вместо OData metadata. "
            f"Ответ начинается так: {excerpt or 'пустой ответ'}. "
            f"Тип ответа: {content_type or 'не указан'}; адрес ответа: {final_url or 'не указан'}."
        ) from error
    entity_sets = []
    for element in root.iter():
        if element.tag.endswith("EntitySet") and element.attrib.get("Name"):
            entity_sets.append(element.attrib["Name"])
    bank_documents = [
        name for name in entity_sets
        if name.startswith("Document_") and any(word in name.lower() for word in ("расчетн", "расчётн", "банк"))
    ]
    cash_documents = [
        name for name in entity_sets
        if name.startswith("Document_") and any(word in name.lower() for word in ("кассов", "приходныйкассов", "расходныйкассов"))
    ]
    accounting_registers = [name for name in entity_sets if name.startswith("AccountingRegister_")]
    return {
        "entityCount": len(entity_sets),
        "bankDocuments": sorted(bank_documents)[:30],
        "cashDocuments": sorted(cash_documents)[:30],
        "accountingRegisters": sorted(accounting_registers)[:30],
    }


def odata_json(odata_url: str, token: str, entity: str, limit: int, start: str = "", end: str = "") -> list[dict[str, object]]:
    params = {"$top": str(limit), "$orderby": "Date desc", "$format": "json"}
    if start and end:
        params["$filter"] = f"Date ge datetime'{start}T00:00:00' and Date lt datetime'{end}T00:00:00'"
    query = urllib.parse.urlencode(params)
    resource = urllib.parse.quote(entity, safe="_")
    request = urllib.request.Request(
        f"{odata_url}/{resource}?{query}",
        headers={"Authorization": "Basic " + token, "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=20, context=ssl.create_default_context()) as response:
            payload = json.loads(response.read(8 * 1024 * 1024).decode("utf-8"))
    except urllib.error.HTTPError as error:
        # Некоторые конфигурации 1С:Фреш не принимают фильтр Date через
        # стандартный OData, хотя без фильтра документы отдают корректно.
        # Не скрываем данные и не прерываем работу Нейлы: период дополнительно
        # отфильтруется в интерфейсе после безопасного чтения.
        if error.code == 500 and start and end:
            return odata_json(odata_url, token, entity, limit, "", "")
        raise
    if isinstance(payload.get("d"), dict):
        return payload["d"].get("results", [])
    return payload.get("value", [])


def read_value(row: dict[str, object], *names: str) -> str:
    for name in names:
        value = row.get(name)
        if value not in (None, ""):
            return str(value)
    return ""


def account_preview(odata_url: str, token: str, limit: int, start: str = "", end: str = "") -> list[dict[str, object]]:
    documents = [
        ("Document_ПоступлениеНаРасчетныйСчет", "in", "51", "Поступление на расчётный счёт"),
        ("Document_СписаниеСРасчетногоСчета", "out", "51", "Списание с расчётного счёта"),
        ("Document_ПриходныйКассовыйОрдер", "in", "50", "Приходный кассовый ордер"),
        ("Document_РасходныйКассовыйОрдер", "out", "50", "Расходный кассовый ордер"),
    ]
    operations = []
    for entity, direction, account, title in documents:
        try:
            rows = odata_json(odata_url, token, entity, limit, start, end)
        except urllib.error.HTTPError as error:
            if error.code == 404:
                continue
            raise
        for row in rows:
            if not isinstance(row, dict):
                continue
            operations.append({
                "direction": direction,
                "date": read_value(row, "Date", "Дата"),
                "number": read_value(row, "Number", "Номер"),
                "amount": read_value(row, "Amount", "СуммаДокумента", "Сумма"),
                "counterparty": read_value(row, "Контрагент", "КонтрагентПредставление", "Контрагент_Name"),
                "purpose": read_value(row, "НазначениеПлатежа", "Комментарий", "Содержание"),
                "account": account,
                "title": title,
            })
    return operations[:limit]


def parse_odata_date(value: str) -> str:
    import re
    match = re.search(r"/Date\((-?\d+)", value)
    if match:
        from datetime import datetime, timezone
        return datetime.fromtimestamp(int(match.group(1)) / 1000, timezone.utc).date().isoformat()
    return value[:10]


def normalize_amount(value: str) -> int | None:
    try:
        return round(float(value.replace(",", ".")) * 100)
    except ValueError:
        return None


def reconcile_bank_operations(operations: list[dict[str, object]]) -> list[dict[str, object]]:
    if not ACTIVE_CONNECTION:
        raise ValueError("Сначала подтвердите подключение к 1С на странице «Подключения».")
    documents = []
    for entity, direction in [("Document_ПоступлениеНаРасчетныйСчет", "in"), ("Document_СписаниеСРасчетногоСчета", "out")]:
        for row in odata_json(ACTIVE_CONNECTION["odataUrl"], ACTIVE_CONNECTION["token"], entity, 300):
            if isinstance(row, dict):
                amount = normalize_amount(read_value(row, "Amount", "СуммаДокумента", "Сумма"))
                date = parse_odata_date(read_value(row, "Date", "Дата"))
                if amount is not None and len(date) == 10:
                    documents.append({"direction": direction, "date": date, "kopecks": amount, "number": read_value(row, "Number", "Номер")})
    result = []
    for operation in operations[:500]:
        date = str(operation.get("date", ""))
        direction = str(operation.get("direction", ""))
        kopecks = operation.get("kopecks")
        match = next((document for document in documents if document["date"] == date and document["direction"] == direction and document["kopecks"] == kopecks), None)
        result.append({"reference": operation.get("reference", ""), "state": "matched" if match else "missing", "documentNumber": match["number"] if match else ""})
    return result


def accounting_register_schema(odata_url: str, token: str) -> dict[str, list[str]]:
    """Return field names from metadata only, never accounting-register values."""
    request = urllib.request.Request(
        odata_url + "/$metadata",
        headers={"Authorization": "Basic " + token, "Accept": "application/xml"},
    )
    with urllib.request.urlopen(request, timeout=20, context=ssl.create_default_context()) as response:
        root = ElementTree.fromstring(response.read(MAX_METADATA))
    entity_types = {
        element.attrib.get("Name", ""): element.attrib.get("EntityType", "").rsplit(".", 1)[-1]
        for element in root.iter()
        if element.tag.endswith("EntitySet") and element.attrib.get("Name", "").startswith("AccountingRegister_Хозрасчетный")
    }
    types = {element.attrib.get("Name", ""): element for element in root.iter() if element.tag.endswith("EntityType")}
    return {
        entity: sorted(child.attrib["Name"] for child in types.get(type_name, []) if child.tag.endswith("Property") and child.attrib.get("Name"))
        for entity, type_name in entity_types.items()
    }


class Handler(SimpleHTTPRequestHandler):
    server_version = "OPORA-Accounting/0.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def send_json(self, status: int, payload: dict[str, object]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/api/telegram/status":
            self.send_json(HTTPStatus.OK, telegram_status())
            return
        if self.path == "/api/openai/status":
            self.send_json(HTTPStatus.OK, openai_status())
            return
        if self.path.startswith("/api/mail/status?"):
            try:
                project_id = mail_project_id(urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).get("projectId", [""])[0])
                self.send_json(HTTPStatus.OK, mail_status(project_id))
            except ValueError as error:
                self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
            return
        if self.path == "/api/diadoc/status":
            self.send_json(HTTPStatus.OK, diadoc_status())
            return
        if self.path == "/api/sbis/status":
            self.send_json(HTTPStatus.OK, sbis_status())
            return
        if self.path == "/api/1c/cash-audit/latest":
            path = SETTINGS_DIR / "cash-audit.json"
            self.send_json(HTTPStatus.OK, {"report": json.loads(path.read_text()) if path.exists() else None})
            return
        if self.path == "/api/1c/status":
            self.send_json(HTTPStatus.OK, public_connection_status())
            return
        super().do_GET()

    def do_POST(self) -> None:
        if self.path not in {"/api/1c/test", "/api/1c/bank-preview", "/api/1c/monthly-preview", "/api/1c/reconcile", "/api/1c/accounting-schema", "/api/1c/cash-audit", "/api/sbis/connect", "/api/sbis/check", "/api/sbis/documents", "/api/diadoc/connect", "/api/diadoc/check", "/api/mail/connect", "/api/mail/check", "/api/openai/connect", "/api/openai/check", "/api/openai/chat", "/api/telegram/connect", "/api/telegram/check"}:
            self.send_json(HTTPStatus.NOT_FOUND, {"error": "Маршрут не найден."})
            return
        if self.path.startswith("/api/sbis/"):
            self.handle_sbis()
            return
        if self.path.startswith("/api/diadoc/"):
            self.handle_diadoc()
            return
        if self.path.startswith("/api/mail/"):
            self.handle_mail()
            return
        if self.path.startswith("/api/openai/"):
            self.handle_openai()
            return
        if self.path.startswith("/api/telegram/"):
            self.handle_telegram()
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_BODY:
                raise ValueError("Некорректный размер запроса.")
            payload = json.loads(self.rfile.read(length))
            if self.path == "/api/1c/cash-audit":
                from cash_control import analyze
                report = analyze(check_saved_connection(), str(payload.get("start", "")), str(payload.get("end", "")))
                target = SETTINGS_DIR / "cash-audit.json"
                temporary = target.with_suffix(".tmp")
                temporary.write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")
                os.chmod(temporary, 0o600)
                temporary.replace(target)
                self.send_json(HTTPStatus.OK, {"report": report})
                return
            if self.path == "/api/1c/reconcile":
                rows = payload.get("operations", [])
                if not isinstance(rows, list):
                    raise ValueError("Некорректные данные операций для сверки.")
                self.send_json(HTTPStatus.OK, {"ok": True, "results": reconcile_bank_operations(rows)})
                return
            if self.path == "/api/1c/monthly-preview":
                if not ACTIVE_CONNECTION:
                    raise ValueError("Сначала подтвердите подключение к 1С на странице «Подключения».")
                start = str(payload.get("start", ""))
                end = str(payload.get("end", ""))
                self.send_json(HTTPStatus.OK, {"ok": True, "operations": account_preview(ACTIVE_CONNECTION["odataUrl"], ACTIVE_CONNECTION["token"], 300, start, end)})
                return
            if self.path == "/api/1c/accounting-schema":
                if not ACTIVE_CONNECTION:
                    raise ValueError("Сначала подтвердите подключение к 1С на странице «Подключения»." )
                self.send_json(HTTPStatus.OK, {"ok": True, "fields": accounting_register_schema(ACTIVE_CONNECTION["odataUrl"], ACTIVE_CONNECTION["token"])})
                return
            profile = connection_settings()
            kind = str(payload.get("kind") or profile.get("kind", "fresh"))
            raw_url = str(payload.get("url") or profile.get("url", ""))
            username = str(payload.get("username") or profile.get("username", "")).strip()
            password = str(payload.get("password", "")) or saved_password()
            if not username or not password:
                raise ValueError("Укажите служебный логин и пароль 1С или сохраните их в Связке ключей.")
            odata_url = normalize_odata_url(raw_url, kind)
            token = base64.b64encode(f"{username}:{password}".encode("utf-8")).decode("ascii")
            request = urllib.request.Request(
                odata_url + "/$metadata",
                headers={"Authorization": "Basic " + token, "Accept": "application/xml"},
            )
            with urllib.request.urlopen(request, timeout=15, context=ssl.create_default_context()) as response:
                # В типовой Бухгалтерии metadata может содержать тысячи
                # объектов и быть больше 4 МБ. Не обрезаем корректный XML.
                metadata = response.read(MAX_METADATA)
                content_type = response.headers.get_content_type()
                final_url = response.geturl()
            result = inspect_metadata(metadata, content_type, final_url)
            result.update({"ok": True, "odataUrl": odata_url})
            ACTIVE_CONNECTION.update({"odataUrl": odata_url, "token": token})
            if payload.get("remember") and str(payload.get("password", "")):
                save_password(str(payload["password"]))
            save_connection_profile(kind, raw_url, username, "connected")
            if self.path == "/api/1c/bank-preview":
                result["operations"] = account_preview(odata_url, token, min(max(int(payload.get("limit", 10)), 1), 10))
            self.send_json(HTTPStatus.OK, result)
        except urllib.error.HTTPError as error:
            messages = {
                401: "1С отклонила логин или пароль.",
                403: "У пользователя нет права удалённого доступа OData.",
                404: "OData по этому адресу не найден. Проверьте публикацию и адрес приложения.",
            }
            message = messages.get(error.code, f"1С вернула HTTP {error.code}.")
            if "raw_url" in locals() and raw_url and username:
                save_connection_profile(kind, raw_url, username, "error", message)
            self.send_json(error.code, {"error": message})
        except (urllib.error.URLError, TimeoutError):
            message = "Не удалось связаться с 1С. Проверьте адрес, сеть и публикацию."
            if "raw_url" in locals() and raw_url and username:
                save_connection_profile(kind, raw_url, username, "error", message)
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": message})
        except (ValueError, json.JSONDecodeError) as error:
            print(f"OData check rejected: {error}", flush=True)
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except Exception:
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Не удалось проверить подключение."})

    def handle_telegram(self) -> None:
        origin = self.headers.get("Origin", "")
        if origin and urllib.parse.urlsplit(origin).hostname not in {"localhost", "127.0.0.1"}:
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Откройте локальное рабочее место."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_BODY:
                raise ValueError("Некорректный размер запроса.")
            payload = json.loads(self.rfile.read(length))
            token = str(payload.get("token") or telegram_secret()).strip()
            me = telegram_api(token, "getMe")
            webhook = telegram_api(token, "getWebhookInfo")
            if webhook.get("url"):
                raise ValueError("У этого бота уже настроен другой обработчик Telegram. ОПОРА не меняла его настройки.")
            if self.path == "/api/telegram/connect":
                previous = telegram_secret()
                telegram_secret(token)
                settings = telegram_settings() if token == previous else {}
                settings.update({"username": me.get("username", ""),
                                 "pairCode": settings.get("pairCode") or ("" if settings.get("chatId") else secrets.token_urlsafe(16)),
                                 "mode": settings.get("mode", "Нейла"), "error": ""})
                save_telegram_settings(settings)
                start_telegram_poller()
            self.send_json(HTTPStatus.OK, telegram_status())
        except urllib.error.HTTPError as error:
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": "Telegram не принял токен бота или запрос. Проверьте токен в BotFather."})
        except (urllib.error.URLError, TimeoutError):
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": "Нет связи с Telegram. Повторите попытку позже."})
        except (ValueError, json.JSONDecodeError) as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except Exception:
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Не удалось подключить Telegram."})

    def handle_openai(self) -> None:
        origin = self.headers.get("Origin", "")
        if origin and urllib.parse.urlsplit(origin).hostname not in {"localhost", "127.0.0.1"}:
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Откройте локальное рабочее место."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_BODY:
                raise ValueError("Некорректный размер запроса.")
            payload = json.loads(self.rfile.read(length))
            if self.path == "/api/openai/chat":
                if not isinstance(payload, dict) or not isinstance(payload.get("history", []), list):
                    raise ValueError("Некорректный формат сообщения.")
                name = str(payload.get("agent") or "")
                message = str(payload.get("message") or "").strip()
                allowed = payload.get("allowedAgents", [])
                if not isinstance(allowed, list) or len(allowed) > 10:
                    raise ValueError("Некорректный список навыков проекта.")
                selected = [item for item in zam_skills_for(message) if item in allowed] if name == "Зам" else []
                answer = openai_chat(name, message, payload.get("history", []), allowed)
                self.send_json(HTTPStatus.OK, {"agent": name, "answer": answer, "skills": selected})
                return
            agent_id = str(payload.get("agentId") or openai_settings().get("agentId") or "").strip()
            api_key = str(payload.get("apiKey") or openai_secret()).strip()
            agent = check_openai_agent(agent_id, api_key)
            if self.path == "/api/openai/connect":
                openai_secret(api_key)
            write_openai_status(agent_id, str(agent.get("name") or "Зам"), str(agent.get("model") or ""), "connected")
            self.send_json(HTTPStatus.OK, {"ok": True, "agentName": agent.get("name") or "Зам",
                                                "model": agent.get("model") or ""})
        except urllib.error.HTTPError as error:
            detail = error.read(2048).decode("utf-8", errors="replace")
            message = ("На API-балансе OpenAI нет средств. Пополните баланс, затем повторите поручение."
                       if error.code == 429 and "credit_balance_exhausted" in detail else
                       {401: "OpenAI отклонил API-ключ.",
                        403: "У ключа нет доступа к агентам или ответам. Проверьте права api.agents.read и api.responses.write.",
                        404: "Зам не найден в проекте этого ключа. Проверьте проект и ID.",
                        429: "Лимит запросов или расходов OpenAI достигнут."}.get(error.code, f"OpenAI вернул HTTP {error.code}."))
            if self.path == "/api/openai/check" and "agent_id" in locals():
                settings = openai_settings()
                write_openai_status(agent_id, str(settings.get("agentName") or ""), str(settings.get("model") or ""), "error", message)
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": message})
        except (urllib.error.URLError, TimeoutError):
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": "Нет связи с OpenAI. Повторите попытку позже."})
        except (ValueError, json.JSONDecodeError) as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except Exception:
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Не удалось проверить подключение OpenAI."})

    def handle_mail(self) -> None:
        origin = self.headers.get("Origin", "")
        if origin and urllib.parse.urlsplit(origin).hostname not in {"localhost", "127.0.0.1"}:
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Откройте локальное рабочее место."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_BODY:
                raise ValueError("Некорректный размер запроса.")
            payload = json.loads(self.rfile.read(length))
            project_id = mail_project_id(payload.get("projectId"))
            settings = mail_settings().get(project_id, {})
            provider = str(payload.get("provider") or settings.get("provider") or "")
            address = str(payload.get("address") or settings.get("address") or "").strip().lower()
            password = str(payload.get("appPassword") or mail_secret(project_id))
            check_mail(provider, address, password)
            if self.path == "/api/mail/connect":
                mail_secret(project_id, password)
            write_mail_status(project_id, provider, address, "connected")
            self.send_json(HTTPStatus.OK, {"ok": True, "status": "connected"})
        except (imaplib.IMAP4.error, UnicodeError):
            message = "Почта отклонила вход. Проверьте адрес, пароль приложения и доступ IMAP."
            if "project_id" in locals():
                write_mail_status(project_id, provider, address, "error", message)
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": message})
        except (OSError, TimeoutError):
            message = "Нет связи с почтовым сервером."
            if "project_id" in locals():
                write_mail_status(project_id, provider, address, "error", message)
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": message})
        except (ValueError, json.JSONDecodeError) as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})

    def handle_diadoc(self) -> None:
        origin = self.headers.get("Origin", "")
        if origin and urllib.parse.urlsplit(origin).hostname not in {"localhost", "127.0.0.1"}:
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Откройте локальное рабочее место."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_BODY:
                raise ValueError("Некорректный размер запроса.")
            payload = json.loads(self.rfile.read(length))
            client_id = str(payload.get("clientId") or diadoc_settings().get("clientId") or "").strip()
            client_secret = str(payload.get("clientSecret") or diadoc_secret("client-secret"))
            refresh_token = str(payload.get("refreshToken") or diadoc_secret("refresh-token"))
            if not client_id or not client_secret or not refresh_token:
                raise ValueError("Нужны Client ID, API-ключ и Refresh Token из Кабинета интегратора Контура.")
            organizations = check_diadoc(client_id, client_secret, refresh_token)
            if self.path == "/api/diadoc/connect":
                diadoc_secret("client-secret", client_secret)
            write_diadoc_status(client_id, "connected", organizations=organizations)
            self.send_json(HTTPStatus.OK, {"ok": True, "organizations": organizations})
        except urllib.error.HTTPError as error:
            message = f"Диадок вернул HTTP {error.code}. Проверьте ключ и права API."
            if "client_id" in locals():
                write_diadoc_status(client_id, "error", message)
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": message})
        except (urllib.error.URLError, TimeoutError):
            message = "Нет связи с Диадоком. Повторите попытку позже."
            if "client_id" in locals():
                write_diadoc_status(client_id, "error", message)
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": message})
        except (ValueError, json.JSONDecodeError) as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except Exception:
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Не удалось проверить Диадок."})

    def handle_sbis(self) -> None:
        origin = self.headers.get("Origin", "")
        if origin and urllib.parse.urlsplit(origin).hostname not in {"localhost", "127.0.0.1"}:
            self.send_json(HTTPStatus.FORBIDDEN, {"error": "Откройте локальное рабочее место."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length <= 0 or length > MAX_BODY:
                raise ValueError("Некорректный размер запроса.")
            payload = json.loads(self.rfile.read(length))
            settings = sbis_settings()
            client_id = str(payload.get("clientId") or settings.get("clientId") or "").strip()
            app_secret = str(payload.get("appSecret") or sbis_secret("app-secret"))
            service_key = str(payload.get("serviceKey") or sbis_secret("service-key"))
            if not client_id or not app_secret or not service_key:
                raise ValueError("Укажите ID приложения, защищённый и сервисный ключи СБИС.")
            if service_key == client_id:
                raise ValueError("Сервисный ключ не может совпадать с ID подключения. Скачайте отдельный ключ в карточке приложения СБИС.")
            token = sbis_token(client_id, app_secret, service_key)
            if self.path in {"/api/sbis/connect", "/api/sbis/check"}:
                # Авторизация проверяет ключи; чтение одного документа проверяет право ЭДО.
                sbis_documents(token, "ДокОтгрВх", "Входящий")
                if self.path == "/api/sbis/connect" and payload.get("save"):
                    sbis_secret("app-secret", app_secret)
                    sbis_secret("service-key", service_key)
                write_sbis_status(client_id, "connected")
                self.send_json(HTTPStatus.OK, {"ok": True, "status": "connected"})
            else:
                self.send_json(HTTPStatus.OK, {"ok": True, "documents": sbis_documents(
                    token, str(payload.get("type", "ДокОтгрВх")), str(payload.get("direction", "Входящий")))})
        except urllib.error.HTTPError as error:
            if self.path == "/api/sbis/check" and "client_id" in locals():
                write_sbis_status(client_id, "error", f"СБИС вернул HTTP {error.code}.")
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": f"СБИС вернул HTTP {error.code}. Проверьте ключи и права API."})
        except (urllib.error.URLError, TimeoutError):
            if self.path == "/api/sbis/check" and "client_id" in locals():
                write_sbis_status(client_id, "error", "Нет связи со СБИС.")
            self.send_json(HTTPStatus.BAD_GATEWAY, {"error": "Нет связи со СБИС. Повторите попытку позже."})
        except (ValueError, json.JSONDecodeError) as error:
            if self.path == "/api/sbis/check" and "client_id" in locals():
                write_sbis_status(client_id, "error", str(error))
            self.send_json(HTTPStatus.BAD_REQUEST, {"error": str(error)})
        except Exception:
            self.send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Не удалось выполнить запрос СБИС."})


if __name__ == "__main__":
    port = int(os.environ.get("OPORA_PORT", "8787"))
    print(f"ОПОРА Бухгалтерия: http://127.0.0.1:{port}")
    threading.Thread(target=connection_monitor, daemon=True).start()
    start_telegram_poller()
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
