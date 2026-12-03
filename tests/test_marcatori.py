#!/usr/bin/env python3
"""Marcatori UISP: se l'estrazione del PDF mescola le squalifiche tra i marcatori, il robot deve scegliere un'altra estrazione.
Caso vero: comunicato N. 7 del 27-11-26 (pypdf metteva Montironi/Foscoli/Galli sotto "10 GOL" e Billi a 10 invece di 12)."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tools'))
import uisp_update as U

TEAMS = ['ROSE AND CROWN', 'TIKI FC', 'AC CIECHI', 'OASI DEL MARE', 'FLAMINGO FC', 'TINTO TEAM', 'A.C. ARZON', 'THE RIMINESER F.P.']
HEAD = 'COMUNICATO N. 7 DEL 27/11/26\n'
GOOD = HEAD + """PROVVEDIMENTI DISCIPLINARI
SQUALIFICHE:
MONTIRONI LUCA (TINTO TEAM) 2 giornate
FOSCOLI NICOLA (A.C. ARZON) 1 giornata
CLASSIFICA MARCATORI
17 GOL
KLYVCHUK DENYS (ROSE AND CROWN)
12 GOL
BILLI MATTEO (AC CIECHI)
LASAGNI EDOARDO (OASI DEL MARE)
10 GOL
UGOLINI LUCA (FLAMINGO FC)
9 GOL
POMPEI GIOVANNI (THE RIMINESER F.P.)
"""
MIXED = HEAD + """PROVVEDIMENTI DISCIPLINARI
SQUALIFICHE:
CLASSIFICA MARCATORI
17 GOL
KLYVCHUK DENYS (ROSE AND CROWN)
12 GOL
LASAGNI EDOARDO (OASI DEL MARE)
10 GOL
UGOLINI LUCA (FLAMINGO FC)
MONTIRONI LUCA (TINTO TEAM) 2 giornate
FOSCOLI NICOLA (A.C. ARZON) 1 giornata
BILLI MATTEO (AC CIECHI)
9 GOL
POMPEI GIOVANNI (THE RIMINESER F.P.)
"""
NAME = 'Calcio a 7 _ giornata 6 _ N. 7 del 27-11-26 - gg 6.pdf'
ok = fails = 0


def check(what, cond):
    global ok, fails
    print(('OK   ' if cond else 'ERRORE ') + what)
    ok += cond
    fails += not cond


m = U.parse(MIXED, NAME, TEAMS)
g = U.parse(GOOD, NAME, TEAMS)
check('le squalifiche non diventano marcatori', not any(s['name'].startswith(('Montironi', 'Foscoli')) for s in m['scorers']))
check('estrazione mescolata riconosciuta', m['scorers_bad'] == 2 and g['scorers_bad'] == 0)
check('si preferisce l\'estrazione giusta', U.quality(g) > U.quality(m))
data = {'rounds': [], 'standings': []}
U.process(data, [MIXED, GOOD], NAME)
gol = {s['name']: s['goals'] for s in data['scorers']}
check('Billi 12 gol, Ugolini 10, Pompei 9', gol.get('Billi Matteo') == 12 and gol.get('Ugolini Luca') == 10 and gol.get('Pompei Giovanni') == 9)
check('squalifiche lette e contate nei cartellini', len(data['discipline']['squalifiche']) == 2 and data['cards']['A.C. Arzon']['esp'] == 1)
print('\n%d controlli ok, %d errori' % (ok, fails))
sys.exit(1 if fails else 0)
