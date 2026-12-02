"""Read-only account 51 diagnostics. No universal classification or accounting writes."""
import json
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen


def read_all(connection, path, params=None, max_rows=50000, page_size=500):
    rows = []
    while len(rows) < max_rows:
        query = {"$format": "json", "$top": str(page_size), "$skip": str(len(rows)), **(params or {})}
        url = connection["odataUrl"] + "/" + quote(path, safe="/(),'=$") + "?" + urlencode(query, quote_via=quote)
        with urlopen(Request(url, headers={"Authorization": "Basic " + connection["token"]}), timeout=60) as response:
            raw = response.read(32 * 1024 * 1024 + 1)
        if len(raw) > 32 * 1024 * 1024:
            raise ValueError("Ответ 1С слишком большой. Сократите период проверки.")
        payload = json.loads(raw)
        page = payload.get("value", payload.get("d", {}).get("results", []))
        if not isinstance(page, list):
            raise ValueError("1С вернула неожиданный формат списка.")
        rows.extend(page)
        if not page or (len(page) < page_size and not payload.get("odata.nextLink") and not payload.get("d", {}).get("__next")):
            return rows
    raise ValueError("Достигнут предел чтения. Полнота данных не подтверждена; сократите период.")


def money(value):
    return int((Decimal(str(value or 0)) * 100).quantize(Decimal("1")))


def summarize_balances(rows):
    fields = {"opening": "СуммаOpeningBalance", "debit": "СуммаTurnoverDr", "credit": "СуммаTurnoverCr", "closing": "СуммаClosingBalance"}
    for row in rows:
        if any(field not in row for field in fields.values()):
            raise ValueError("В регистре отсутствуют необходимые показатели ОСВ.")
    return {key: sum(money(row[field]) for row in rows) for key, field in fields.items()}


def analyze(connection, start, end):
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    today = datetime.now(timezone(timedelta(hours=3))).date()
    if first > last or last > today or (last - first).days > 366:
        raise ValueError("Выберите период не более года, заканчивающийся не позже сегодня.")
    accounts = read_all(connection, "ChartOfAccounts_Хозрасчетный")
    account = next((r for r in accounts if str(r.get("Code", "")).strip() == "51"), None)
    if not account:
        raise ValueError("Счёт 51 не найден в плане счетов этой базы.")
    key = account["Ref_Key"]
    organizations = {r["Ref_Key"]: r.get("Description", r["Ref_Key"]) for r in read_all(connection, "Catalog_Организации")}
    banks = {r["Ref_Key"]: r.get("Description", r.get("НомерСчета", r["Ref_Key"])) for r in read_all(connection, "Catalog_БанковскиеСчета")}
    months, warnings = [], []
    cursor = first
    while cursor <= last:
        next_month = (cursor.replace(day=28) + timedelta(days=4)).replace(day=1)
        stop = min(last, next_month - timedelta(days=1))
        path = ("AccountingRegister_Хозрасчетный/BalanceAndTurnovers("
                f"StartPeriod=datetime'{cursor}T00:00:00',EndPeriod=datetime'{stop}T23:59:59')")
        rows = read_all(connection, path, {"$filter": f"Account_Key eq guid'{key}'"})
        if any(r.get("Account_Key") != key for r in rows):
            raise ValueError("1С не применила фильтр счёта 51.")
        groups = {}
        for row in rows:
            group = (row.get("Организация_Key", ""), row.get("ExtDimension1", ""))
            groups.setdefault(group, []).append(row)
        entries = []
        for (org, bank), items in groups.items():
            totals = summarize_balances(items)
            entry = {"organization": organizations.get(org, org), "bank": banks.get(bank, bank), **totals}
            entries.append(entry)
            if totals["credit"] and not totals["debit"]:
                warnings.append({"month": str(cursor)[:7], "organization": entry["organization"], "bank": entry["bank"], "reason": "Есть кредитовый оборот без дебетового. Требует проверки по выписке; это не подтверждённая ошибка."})
            if totals["opening"] + totals["debit"] - totals["credit"] != totals["closing"]:
                warnings.append({"month": str(cursor)[:7], "organization": entry["organization"], "bank": entry["bank"], "reason": "Не выполнено равенство начального остатка, оборотов и конечного остатка."})
        months.append({"month": str(cursor)[:7], "start": str(cursor), "end": str(stop), **summarize_balances(rows), "accounts": entries})
        cursor = next_month
    documents, issues = [], []
    for entity, direction in [("ПоступлениеНаРасчетныйСчет", "in"), ("СписаниеСРасчетногоСчета", "out")]:
        rows = read_all(connection, "Document_" + entity, {"$orderby": "Date,Ref_Key", "$select": "Date,Number,Posted,DeletionMark,СуммаДокумента,Ref_Key", "$filter": f"Date ge datetime'{start}T00:00:00' and Date lt datetime'{last + timedelta(days=1)}T00:00:00'"}, page_size=5000)
        for row in rows:
            day = str(row.get("Date", ""))[:10]
            if not start <= day <= end:
                raise ValueError("1С вернула документы вне периода. Полнота отбора не подтверждена.")
            doc = {"date": day, "number": row.get("Number", ""), "direction": direction, "amount": money(row.get("СуммаДокумента", 0)), "posted": row.get("Posted"), "deleted": row.get("DeletionMark"), "reference": row.get("Ref_Key", ""), "entity": entity}
            documents.append(doc)
            if row.get("Posted") is False and row.get("DeletionMark") is not True:
                issues.append({**doc, "reason": "Документ не проведён"})
            if row.get("DeletionMark") is True:
                issues.append({**doc, "reason": "Документ помечен на удаление"})
    latest = max((d["date"] for d in documents if not d["deleted"]), default=None)
    return {"id": datetime.now(timezone.utc).isoformat(), "start": start, "end": end, "status": "partial", "months": months, "warnings": warnings, "issues": issues, "documentCount": len(documents), "latestDocumentDate": latest,
            "source": "1С · регистр Хозрасчётный · счёт 51", "baseUrl": connection["odataUrl"].split("/odata/")[0],
            "limitations": ["Банковская выписка как независимый источник не подключена: сверка с банком не выполнена.", "Последняя дата документа не доказывает полноту загрузки выписки.", "Классификация статей, дубли и клиентские правила пока не проверены.", "Ссылка открывает базу 1С; автоматический переход к ОСВ с периодом ещё не реализован."],
            "summary": f"Прочитан регистр счёта 51 за {start} — {end}. Документов: {len(documents)}; замечаний по оборотам: {len(warnings)}; проблемных документов: {len(issues)}. Сверка с банковской выпиской ещё не выполнена. Учёт не изменялся."}
