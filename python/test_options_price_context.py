import json
import math
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import marketdata_history as history
from marketdata_model import reconstruct
from options_price_context import build_price_context, condition, atm_reference, valid_bar
from test_marketdata_history import quote, CFG, DAY, CLOSE


def bar(day, close=100, high=101, low=99):
    return dict(date=day,o=100,h=high,l=low,c=close,v=1000)


class PriceContextTests(unittest.TestCase):
    def test_same_horizon_archive_only_and_exact_expiry(self):
        day=reconstruct([quote(),quote('put'),quote('call',105,'2026-09-25',10000)],'SPY',DAY,CLOSE,CFG)
        day['captured_at']='chain-capture'
        cfg={**CFG,'exit_date':'2026-09-09'}
        with tempfile.TemporaryDirectory() as td, patch.object(history,'DB_PATH',Path(td)/'test.db'):
            with history.database() as conn:
                for d,b in [(DAY,bar(DAY,high=150)),('2026-09-08',bar('2026-09-08',103,104,99)),('2026-09-09',bar('2026-09-09',102,103,99)),('2026-09-10',bar('2026-09-10',999,1000,99))]:
                    conn.execute('INSERT INTO prices VALUES(?,?,?,?)',('SPY',d,'price-capture',json.dumps(b)))
            result=build_price_context(day,cfg,'2026-09-18')
            self.assertEqual(result['contracts_used'],2)
            self.assertEqual(result['levels']['call_wall'],100)
            self.assertEqual(result['levels']['put_wall'],100)
            self.assertAlmostEqual(result['atm']['iv'],.25)
            self.assertAlmostEqual(result['target']['expected_move'],100*.25*math.sqrt(5/365))
            self.assertEqual(result['target']['realized_move'],2)
            self.assertAlmostEqual(result['target']['realized_pct'],2)
            self.assertEqual(result['max_up'],4)  # not entry high=150, not future high=1000
            self.assertEqual(result['max_down'],-1)
            self.assertEqual(result['entry_price_capture'],'price-capture')
            self.assertEqual(result['rows'][-1]['date'],'2026-09-09')
            self.assertNotIn('2026-09-07',[r['date'] for r in result['rows']])  # Labor Day
            with history.database() as conn:conn.execute('DELETE FROM prices WHERE day=?',('2026-09-08',))
            gap=build_price_context(day,cfg,'2026-09-18')
            self.assertEqual(gap['missing_sessions'],1)
            self.assertIsNone(gap['max_up'])
            self.assertEqual(gap['target']['realized_move'],2)  # endpoint move can survive a path gap
            self.assertIsNone(next(r for r in gap['rows'] if r['date']=='2026-09-08')['realized_move'])
            weekend=build_price_context(day,{**cfg,'exit_date':'2026-09-06'},'2026-09-18')
            self.assertIsNone(weekend['target'])
            with history.database() as conn:conn.execute('DELETE FROM prices WHERE day=?',(DAY,))
            missing=build_price_context(day,cfg,'2026-09-18')
            self.assertIsNone(missing['anchor']);self.assertIsNone(missing['target']['expected_move']);self.assertIsNone(missing['target']['realized_move'])

    def test_unaligned_price_and_missing_atm(self):
        day=reconstruct([quote(),quote('put')],'SPY',DAY,CLOSE,CFG);day['captured_at']='chain'
        with tempfile.TemporaryDirectory() as td, patch.object(history,'DB_PATH',Path(td)/'test.db'):
            with history.database() as conn:conn.execute('INSERT INTO prices VALUES(?,?,?,?)',('SPY',DAY,'price',json.dumps(bar(DAY,110,111,99))))
            result=build_price_context(day,{**CFG,'exit_date':DAY},'2026-09-18')
            self.assertFalse(result['aligned']);self.assertIsNone(result['atm']);self.assertIsNone(result['expiry_expected_move'])
        self.assertIsNone(atm_reference([day['contracts'][0]],100))
        self.assertIsNone(atm_reference(day['contracts'],110))
        self.assertIsNone(valid_bar(bar(DAY,105,101,99),DAY))
        self.assertIsNone(valid_bar(bar(DAY),'2026-09-08'))

    def test_pinning_requires_three_consecutive_post_entry_closes(self):
        rows=[dict(date=d,bar=bar(d,100.1,100.4,99.8)) for d in ['2026-09-14','2026-09-15','2026-09-16','2026-09-17']]
        walls=dict(call_wall=100,put_wall=95)
        self.assertEqual(condition(rows,0,walls,'2026-09-14','2026-09-18')['code'],'entry')
        self.assertEqual(condition(rows,3,walls,'2026-09-14','2026-09-18')['code'],'pinning_candidate')
        self.assertEqual(condition(rows,3,walls,'2026-09-14','2026-09-25')['code'],'wall_test')
        rows[2]['bar']=None
        self.assertEqual(condition(rows,3,walls,'2026-09-14','2026-09-18')['code'],'wall_test')
        rows[3]['bar']=bar('2026-09-17',102,103,99)
        self.assertEqual(condition(rows,3,walls,'2026-09-14','2026-09-18')['code'],'above_call_wall')
        rows[2]['bar']=bar('2026-09-16')
        self.assertEqual(condition(rows,3,walls,'2026-09-14','2026-09-18')['code'],'call_breakout')
        rows[3]['bar']=bar('2026-09-17',94,101,93)
        self.assertEqual(condition(rows,3,walls,'2026-09-14','2026-09-18')['code'],'put_breakdown')
        self.assertEqual(condition(rows,3,dict(call_wall=94,put_wall=100),'2026-09-14','2026-09-18')['code'],'overlapping_walls')


if __name__=='__main__':unittest.main()
