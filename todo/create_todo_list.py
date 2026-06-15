from datetime import datetime, timedelta, timezone

from mtd.lib.task_store import connect, create_task


TASKS = [
    ("morning-reset", "Morning reset: inbox zero, desk clear, plan the day", 16, "high", "Start with a clean surface and a short written plan."),
    ("ship-one-useful-thing", "Ship one useful thing before lunch", 28, "high", "Small is fine; merged, sent, posted, or otherwise real."),
    ("deep-clean-downloads", "Delete the ancient stuff in Downloads", 49, "medium", "Archive anything important, then be ruthless."),
    ("cook-something-new", "Cook something new and actually write down the recipe", 74, "medium", "Bonus points for something freezer-friendly."),
    ("future-self-note", "Write a note that future you will be glad exists", 120, "low", "Document one setup, decision, or recurring pain point."),
    ("pick-new-recipe", "Pick the new recipe", 26, "medium", "Choose one recipe with clear steps and realistic prep time."),
    ("buy-recipe-groceries", "Buy the recipe groceries", 48, "medium", "Get every ingredient before cooking starts."),
    ("prep-recipe-ingredients", "Prep the recipe ingredients", 72, "high", "Chop, measure, thaw, and stage the annoying parts."),
]

RELATIONS = [
    {"source_id": "buy-recipe-groceries", "kind": "allows", "target_id": "pick-new-recipe"},
    {"source_id": "prep-recipe-ingredients", "kind": "allows", "target_id": "buy-recipe-groceries"},
    {"source_id": "cook-something-new", "kind": "allows", "target_id": "prep-recipe-ingredients"},
]


def main():
    now = datetime.now(timezone.utc).replace(microsecond=0)
    with connect() as con:
        for task_id, title, hours, priority, notes in TASKS:
            payload = {
                "id": task_id,
                "title": title,
                "python_class": "ManualTask",
                "state": "IDLE",
                "deadline": (now + timedelta(hours=hours)).isoformat(),
                "priority": priority,
                "notes": notes,
                "source": "create_todo_list.py",
            }
            create_task(con, payload, task_id=task_id)

        for relation in RELATIONS:
            con.execute(
                """
                insert or ignore into relations (source_id, target_id, kind)
                values (?, ?, ?)
                """,
                (relation["source_id"], relation["target_id"], relation["kind"]),
            )
        con.commit()


if __name__ == "__main__":
    main()
