"""Explain the published, matched hypothesis comparisons without causal claims."""

_METHODS = {
    "category_dropout": (
        "Сравниваются сопоставимые по исходной частоте и расходам VIP: доля тех, "
        "у кого привычная категория отсутствует в двух последних покупках. "
        "Исчезновение привычной категории может указывать на изменение потребностей или места покупок."
    ),
    "lower_last_basket": (
        "Сравниваются сопоставимые по исходной частоте и расходам VIP: доля тех, "
        "у кого сумма последнего чека ниже средней суммы предыдущих покупок. "
        "Меньший чек может отражать изменение состава или объёма покупок."
    ),
    "stock_up_pause": (
        "Сравниваются сопоставимые по исходной частоте и расходам VIP: доля тех, "
        "у кого наблюдалась крупная закупка категории с последующей длинной паузой. "
        "Закупка может отсрочить следующую покупку; связь частично обусловлена тем, "
        "что длинная пауза также входит в признаки отнесения к группе риска."
    ),
}


def explain_hypothesis(row):
    """Return method and interpretation for a hypothesis_evidence mapping."""
    method = _METHODS.get(row.get("hypothesis_key"), "Сравнение сопоставимых групп VIP по наблюдаемому признаку.")
    delta = row.get("delta_pp")
    if not row.get("risk_total") or not row.get("active_total") or delta is None:
        interpretation = "Нет данных для сравнения: одна или обе сопоставимые группы пусты."
    elif delta > 0:
        interpretation = f"В группе риска доля выше на {float(delta):.1f} п. п."
    elif delta < 0:
        interpretation = f"В группе риска доля ниже на {abs(float(delta)):.1f} п. п."
    else:
        interpretation = "Доли в сопоставимых группах равны."
    if row.get("small_sample"):
        interpretation += " Малая сопоставимая выборка: результат следует трактовать осторожно."
    interpretation += " Наблюдаемая связь не доказывает причинность."
    return {"method": method, "interpretation": interpretation}
