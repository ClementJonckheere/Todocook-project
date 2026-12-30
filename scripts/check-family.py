"""Tests locaux sur une base jetable, après db:migrate, db:seed et next start.

Installer Playwright pour Python puis son navigateur (python -m playwright install chromium).
Lancer python scripts/check-family.py --port 3000. Deux comptes de test sont créés.
"""
import argparse
import os
import uuid
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from playwright.sync_api import expect, sync_playwright


def check(pw, browser, base):
    today = datetime.now(ZoneInfo("Europe/Paris")).date()
    week = (today - timedelta(days=today.weekday())).isoformat()

    def register(name):
        page = browser.new_page(viewport={"width": 390, "height": 844},
                                timezone_id="Europe/Paris", locale="fr-FR")
        result = page.request.post(base + "/api/auth/register", data={
            "email": f"{uuid.uuid4()}@test.local", "password": str(uuid.uuid4()),
            "first_name": name, "last_name": "Test",
        })
        assert result.ok, result.status
        return page

    def api_for(page):
        # Sur loopback, le client HTTP de Playwright ne reprend pas les cookies
        # Secure comme Chromium. Reprendre uniquement la session locale de ce compte.
        cookies = page.context.cookies()
        return pw.request.new_context(extra_http_headers={
            "Cookie": "; ".join(c["name"] + "=" + c["value"] for c in cookies)
        })

    def change(client, **body):
        url = base + "/api/household"
        home = client.get(url).json()["home"]["id"]
        result = client.post(url, data={"home": home, **body})
        assert result.ok, result.status
        return result.json()

    owner = register("Ada")
    page = register("Tom")
    api = api_for(owner)
    member = api_for(page)
    change(member, action="join", token=change(api, action="invite")["token"])
    ingredient = api.get(base + "/api/ingredients?search=Tomate").json()[0]["id"]

    def recipe(grams):
        return {"name": "Plat privé", "servings": 1, "is_public": False,
                "ingredients": [{"ingredient_id": ingredient, "quantity": grams, "unit": "g"}]}

    url = base + "/api/recipes"
    rid = api.post(url, data=recipe(100)).json()["id"]
    assert api.post(base + "/api/meal-plans", data={
        "recipe_id": rid, "date": today.isoformat(), "planned_portions": 1,
    }).ok

    # Attendre le vrai flux, y compris au retour du réseau.
    page.add_init_script("""
      window.EventSource = class extends EventSource {
        constructor(...args) {
          super(...args);
          this.addEventListener('message', e => {
            if (e.data.startsWith('ready ')) console.log('flux actif');
          });
        }
      };
    """)
    def ready():
        return page.expect_console_message(lambda m: m.text == "flux actif")

    with ready():
        page.goto(base + "/liste-courses?semaine=" + week)
    page.get_by_text("100 g", exact=True).wait_for()
    page.evaluate("navigator.serviceWorker.ready.then(r => r.scope)")
    # Le second chargement permet au service worker de garder la page et ses scripts.
    with ready():
        page.reload()
    page.get_by_text("100 g", exact=True).wait_for()
    page.context.set_offline(True)
    page.goto(base + "/dashboard")
    page.get_by_text("Ouvrir ma liste de courses").click()
    page.get_by_text("100 g", exact=True).wait_for()
    with ready():
        page.context.set_offline(False)
    # Attendre que le rattrapage soit terminé avant d'écrire depuis l'autre compte.
    expect(page.get_by_text("· hors connexion", exact=False)).to_have_count(0)
    with page.expect_response(lambda r: "/api/shopping-list?" in r.url):
        assert api.post(base + "/api/shopping-list/extras", data={"week": week, "name": "Savon"}).ok
    page.get_by_text("Savon", exact=True).wait_for()
    assert api.put(f"{url}/{rid}", data=recipe(300)).ok
    page.get_by_text("300 g", exact=True).wait_for()
    assert member.get(f"{url}/{rid}").status == 404
    print("Reconnexion et courses du foyer validées")

    page.route("**/api/users", lambda route: route.abort(), times=1)
    page.route("**/api/daily-logs?*", lambda route: route.fulfill(status=503), times=1)
    page.goto(base + "/profile")
    page.get_by_text("Impossible de charger votre profil.").wait_for()
    page.get_by_role("button", name="Réessayer", exact=True).click()
    page.get_by_text("Historique indisponible.", exact=False).wait_for()
    page.get_by_role("button", name="Réessayer", exact=True).click()
    page.get_by_text("Calories des 14 derniers jours").wait_for()
    print("Reprise du profil et de l’historique validée")

    page.route("**/api/auth/logout", lambda route: route.fulfill(status=500), times=1)
    button = page.get_by_role("button", name="Se déconnecter")
    button.click()
    page.get_by_text("Déconnexion non confirmée.", exact=False).wait_for()
    assert member.get(base + "/api/auth/me").json()
    assert page.evaluate("!!localStorage.getItem('todocook.shoppingList.v1')")
    button.click()
    page.wait_for_url(base + "/login", timeout=10000)
    page.locator("input[type=password]").wait_for(timeout=10000)
    assert member.get(base + "/api/auth/me").json() is None
    assert not page.evaluate("localStorage.getItem('todocook.shoppingList.v1')")
    print("Déconnexion validée après échec et nouvel essai")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=3000)
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
        try:
            check(pw, chromium, f"http://127.0.0.1:{parser.parse_args().port}")
        finally:
            chromium.close()
