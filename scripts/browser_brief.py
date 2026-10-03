"""Finite local-file Edge acceptance for generated synthetic brief; no hub/provider."""
import json
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/"output/briefs";OUT.mkdir(parents=True,exist_ok=True)
checks=[];outbound=[];errors=[]
def check(name,value):
 assert value,name
 checks.append({"name":name,"passed":True})
with sync_playwright() as p:
 browser=p.chromium.launch(channel="msedge",headless=True)
 page=browser.new_page(viewport={"width":1440,"height":1000})
 page.on("pageerror",lambda e:errors.append(str(e)))
 def route(r):
  if r.request.url.startswith(("file:","data:")):r.continue_()
  else:outbound.append(r.request.url);r.abort()
 page.route("**/*",route)
 page.goto((ROOT/"runtime/briefs/prep-nq.html").as_uri())
 check("NQ synthetic source and prior-close label visible", "synthetic" in page.locator("body").inner_text() and "PRIOR-CLOSE" in page.locator("body").inner_text())
 em=page.locator("section").filter(has=page.get_by_role("heading",name="Prior-close expected move",exact=True))
 check("Independent NQ anchored bounds",em.locator("dd").all_text_contents().count("19800.0")==1 and "20200.0" in em.locator("dd").all_text_contents())
 projection=page.locator("section").filter(has=page.get_by_role("heading",name="Current ETF/futures projection",exact=True))
 check("Independent NQ projection prices", "21600.0" in projection.inner_text() and "22400.0" in projection.inner_text())
 page.screenshot(path=str(OUT/"desktop.png"),full_page=True)
 page.set_viewport_size({"width":390,"height":844})
 check("Mobile has no horizontal overflow",page.locator("body").evaluate("e => e.scrollWidth <= innerWidth"))
 page.screenshot(path=str(OUT/"mobile.png"),full_page=True)
 page.goto((ROOT/"runtime/briefs/review-es.html").as_uri())
 check("Review displays independent synthetic provenance", "Review data quality: synthetic review OHLC" in page.locator("body").inner_text() and "synthetic complete review fixture" in page.locator("body").inner_text())
 historical=page.locator("section").filter(has=page.get_by_role("heading",name="Historical prep quote",exact=True))
 check("Retained prep quote explicitly historical", "not current at review asof" in historical.inner_text() and "2026-09-21T13:30:00Z" in historical.inner_text())
 current=page.locator("section").filter(has=page.get_by_role("heading",name="Review-time current quote",exact=True))
 projected=page.locator("section").filter(has=page.get_by_role("heading",name="Review-time ETF/futures projection",exact=True))
 check("Old quote and projection stale at EOD", "Unavailable" in current.inner_text() and "Unavailable" in projected.inner_text())
 check("ES review retains prep and complete session", "5000" in page.locator("body").inner_text() and "5051" in page.locator("body").inner_text() and page.get_by_role("heading",name="Reviewed cash-reference session").count()==1)
 check("No page errors or external requests",not errors and not outbound)
 browser.close()
(OUT/"acceptance.json").write_text(json.dumps({"checks":checks,"fixtureKind":"synthetic","pageErrors":errors,"outboundRequests":outbound},indent=2),encoding="utf-8")
print(f"{len(checks)} brief browser checks passed")
