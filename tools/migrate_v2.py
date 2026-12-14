"""One-off migration of the 2D booklet map (150 dpi units) to the v2 plan model in meters.

Usage: python3 tools/migrate_v2.py

Venue elements (walls, rooms, doors, facilities) go to data/venues/veenendaal.json.
Per-event furnishing (stands, horeca, activities, decor) goes to data/events/<id>.json as `layout`.
"""
import json, os

K = 45 / 525          # meters per map unit: the hall is ~45 m wide
OX, OY = 295, 212     # top-left corner of the hall becomes (0, 0)


def m(v):
    return round(v * K, 2)


def pt(x, y):
    return [round((x - OX) * K, 2), round((y - OY) * K, 2)]


def rect(id, type, x, y, rw, rh, **kw):
    """Rect in old units (top-left) -> centered element in meters."""
    c = pt(x + rw / 2, y + rh / 2)
    return {"id": id, "type": type, "x": c[0], "y": c[1], "w": m(rw), "d": m(rh), "rot": 0, **kw}


def poly(points):
    vals = [float(v) for v in points.replace(',', ' ').split()]
    return [pt(vals[i], vals[i + 1]) for i in range(0, len(vals), 2)]


def door(id, x, y, w, rot=0):
    c = pt(x, y)
    return {"id": id, "type": "door", "x": c[0], "y": c[1], "w": m(w), "rot": rot}


def point(id, type, x, y, **kw):
    c = pt(x, y)
    return {"id": id, "type": type, "x": c[0], "y": c[1], **kw}


venue = {
    "id": "veenendaal",
    "name": "Veenendaal",
    "version": 2,
    "elements": [
        {"id": "vloer-hal", "type": "floor", "points": poly("295,212 820,212 820,628 295,628"), "name": "Beursvloer"},
        {"id": "vloer-gang", "type": "floor", "points": poly("295,628 752,628 752,676 610,676 610,855 633,855 633,926 495,926 495,900 295,900")},
        {"id": "tribune", "type": "block", "kind": "tribune", "points": poly("300,216 815,216 815,303 300,303"), "h": 0.5, "name": "Tribune"},
        {"id": "podium", "type": "block", "kind": "podium", "points": poly("460,216 656,216 656,250 705,303 411,303 460,250"), "h": 0.9, "name": "Podium"},
        {"id": "muur-buiten-1", "type": "wall", "points": poly("295,212 820,212 820,628"), "thickness": 0.3},
        {"id": "muur-buiten-2", "type": "wall", "points": poly("295,212 295,900 495,900 495,1129 826,1129 826,690"), "thickness": 0.3},
        {"id": "muur-hal", "type": "wall", "points": poly("295,628 752,628"), "thickness": 0.2},
        door("deur-hal-1", 405, 628, 22), door("deur-hal-2", 537, 628, 22),
        door("deur-hal-3", 580, 628, 22), door("deur-hal-4", 711, 628, 22),
        door("nooduitgang-west", 295, 470, 18, 90), door("nooduitgang-oost", 820, 470, 18, 90),
        rect("foyer", "room", 610, 676, 216, 179, kind="ruimte", name="Foyer", walls=True),
        door("deur-foyer", 690, 676, 96), door("ingang-deur", 826, 735, 55, 90),
        rect("balie-ruimte", "room", 752, 630, 74, 60, kind="ruimte", walls=False, color="#f1e3c8"),
        rect("balie", "block", 762, 650, 50, 12, kind="balie", h=1.1, name="Balie",
             text="Hier meld je je aan en kun je terecht met al je vragen."),
        rect("trap", "block", 648, 720, 70, 35, kind="trap", h=0.8, name="Trap"),
        rect("lift", "block", 778, 803, 42, 44, kind="lift", h=2.6, name="Lift"),
        rect("toiletten", "room", 633, 855, 114, 71, kind="toilet", name="Toiletten", walls=True),
        door("deur-toiletten", 690, 855, 24),
        rect("constantijn", "room", 495, 926, 124, 203, kind="zaal", name="Constantijn", programRoom="constantijn", walls=True),
        door("deur-constantijn", 557, 926, 16),
        rect("de-taverne", "room", 619, 926, 128, 203, kind="zaal", name="De Taverne", programRoom="de-taverne", walls=True),
        door("deur-taverne", 627, 926, 12),
        rect("parkeergarage", "room", 747, 855, 79, 274, kind="parkeer", name="Parkeergarage", walls=False, walkable=False, color="#cfd3d6"),
        point("ingang", "facility", 818, 735, kind="ingang", name="Ingang"),
        point("garderobe", "facility", 762, 742, kind="garderobe", name="Garderobe"),
        point("koffie", "facility", 626, 722, kind="koffie", name="Koffie & thee"),
        point("trap-boven", "facility", 683, 770, kind="trap", name="Trap naar Kleine zaal & Forum",
              leadsTo=["forum", "kleine-zaal"], text="Neem de trap of lift naar de eerste verdieping."),
        point("wc", "facility", 690, 890, kind="wc", name="Toiletten", text="Ook een invalidentoilet."),
    ],
}

os.makedirs('data/venues', exist_ok=True)
with open('data/venues/veenendaal.json', 'w') as f:
    json.dump(venue, f, ensure_ascii=False, indent=1)
    f.write('\n')

STAND_COLORS = {"large": "#e89090", "small": "#00513b"}
for name in ['vv-veenendaal', 'ghz-ggz-veenendaal', 'nurse-veenendaal']:
    path = f'data/events/{name}.json'
    ev = json.load(open(path))
    if 'layout' in ev:
        continue
    layout = []
    for s in ev.pop('stands'):
        if s['kind'] == 'point':
            c = pt(s['x'], s['y'])
            layout.append({"id": f"stand-{s['id']}", "type": "stand", "label": s['label'], "style": "table",
                           "x": c[0], "y": c[1], "w": 1.6, "d": 1.6, "rot": 0, "color": "#f5a524"})
        else:
            el = rect(f"stand-{s['id']}", "stand", s['x'], s['y'], s['w'], s['h'], label=s['label'],
                      style="booth", color=STAND_COLORS[s['kind']])
            # the back wall goes to the nearest outer wall for wall-side stands, else to the north
            if el['x'] < 3:
                el['rot'] = 90
            elif el['x'] > 42:
                el['rot'] = -90
            layout.append(el)
    for a in ev['activities']:
        if 'x' in a:
            c = pt(a.pop('x'), a.pop('y'))
            layout.append({"id": f"act-{a['id']}", "type": "activity", "ref": a['id'], "x": c[0], "y": c[1]})
    layout.append(rect("cateringplein", "horeca", 472, 305, 176, 46, kind="catering", name="Cateringplein",
                       text="Lunch, koffie en thee voor alle bezoekers."))
    for i, (x, y) in enumerate([(515, 376), (562, 368), (608, 376)]):
        layout.append(point(f"plant-{i + 1}", "decor", x, y, kind="plant"))
    ev['layout'] = layout
    with open(path, 'w') as f:
        json.dump(ev, f, ensure_ascii=False, indent=2)
        f.write('\n')
    print(name, len(layout), 'elements')
