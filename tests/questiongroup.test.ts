import { expect, it } from 'vitest'
import { setup, sample, url } from './support'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../server/db'
import { Quiz } from '../server/quiz'
import { Problem } from '../server/db'
import { Retention } from '../server/retention'
import { application } from '../server/app'
import { FixtureSheets } from '../server/sheets'
import { Writeback } from '../server/writeback'

it('整組必填、重送、公布及各格回寫', async () => {
  const h = setup()
  try {
    const b = sample()
    b.tabs[0].rows[2][0] = { userEnteredValue: { stringValue: '1-1' } }
    b.tabs[0].rows[3][0] = { userEnteredValue: { stringValue: '1-2' } }
    h.sheets.save(b)
    const aid = h.quiz.create(h.owner, '題組')
    await h.quiz.import(h.owner, aid, url, 1)
    const a = h.member(aid, '100000001'), b2 = h.member(aid, '100000002')
    h.quiz.control(h.owner, aid, 'open')
    expect(() => h.quiz.submit(a.session, aid, '1', {'1-1':'CPU','1-2':' '}, h.seq())).toThrow('所有小題')
    const answers = {'1-1':'CPU','1-2':'記憶體'}
    expect(h.quiz.submit(a.session, aid, '1', answers, h.seq()).status).toBe('已收件')
    expect(h.quiz.submit(a.session, aid, '1', answers, h.seq()).status).toBe('先前已收件')
    h.quiz.submit(b2.session, aid, '1', {'1-1':'乙','1-2':'乙'}, h.seq())
    h.quiz.control(h.owner, aid, 'close')
    const student = h.quiz.view(aid, b2.session).questions[0]
    expect(student.winner).toBe(a.group.label)
    expect(student.winningAnswer).toBeUndefined()
    const p = await h.writer.preview(h.owner, aid, '1')
    expect(p.slots.map((s) => s.expected)).toEqual(['CPU',a.group.label,'記憶體',a.group.label])
    await h.writer.confirm(h.owner, aid, '1', p.key, [])
    expect(JSON.parse(h.quiz.view(aid, b2.session).questions[0].winningAnswer!)).toEqual(answers)
    const written = await h.sheets.read(h.owner, b.id)
    expect(written.tabs[0].rows[2][2].userEnteredValue).toEqual({stringValue:'CPU'})
    expect(written.tabs[0].rows[3][2].userEnteredValue).toEqual({stringValue:'記憶體'})
    const retention = new Retention(h.db)
    expect(retention.change(h.owner,'remove','remove-group',[{id:aid,version:0}])[0].message).toBe('已移除')
    expect(retention.change(h.owner,'restore','restore-group',[{id:aid,version:1}])[0].message).toBe('已還原')
    h.db.session(null,aid)
    const fresh = h.db.one('SELECT * FROM sessions ORDER BY rowid DESC LIMIT 1')!
    h.quiz.join(fresh,undefined,a.group.joinCode)
    const joined = h.db.one('SELECT * FROM sessions WHERE token=?',fresh.token)!
    expect(JSON.parse(h.quiz.view(aid,joined).questions[0].ownAnswer!)).toEqual(answers)
  } finally { h.db.close() }
})

it('題組資料與原收據重啟後保留，升級可重複執行', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'quiz-parts-')), file = join(dir, 'quiz.sqlite'), h = setup(file)
  try {
    const b = sample()
    b.tabs[0].rows[2][0] = { userEnteredValue: { stringValue: '1-1' } }
    b.tabs[0].rows[3][0] = { userEnteredValue: { stringValue: '1-2' } }
    h.sheets.save(b)
    const aid = h.quiz.create(h.owner, '題組')
    await h.quiz.import(h.owner, aid, url, 1)
    const a = h.member(aid, '100000001')
    h.quiz.control(h.owner, aid, 'open')
    h.quiz.submit(a.session, aid, '1', {'1-1':'甲','1-2':'乙'}, h.seq())
    h.quiz.control(h.owner, aid, 'close')
    h.db.close()
    for (let i = 0; i < 2; i++) {
      const db = new Store(file)
      try {
        const view = new Quiz(db, h.sheets).view(aid, a.session)
        expect(view.questions[0].parts?.map((p) => p.q)).toEqual(['1-1','1-2'])
        expect(JSON.parse(view.questions[0].ownAnswer!)).toEqual({'1-1':'甲','1-2':'乙'})
        expect(db.all('PRAGMA foreign_key_check')).toEqual([])
      } finally { db.close() }
    }
  } finally {
    if (h.db.sql.isOpen) h.db.close()
    rmSync(dir, {recursive:true,force:true})
  }
})

it('題組衝突須逐格同意，舊預覽失效後不得提前公布', async () => {
  const h = setup()
  try {
    const b = sample()
    b.tabs[0].rows[2][0] = {userEnteredValue:{stringValue:'1-1'}}
    b.tabs[0].rows[3][0] = {userEnteredValue:{stringValue:'1-2'}}
    h.sheets.save(b)
    const aid=h.quiz.create(h.owner,'題組'); await h.quiz.import(h.owner,aid,url,1)
    const a=h.member(aid,'100000001'); h.quiz.control(h.owner,aid,'open')
    h.quiz.submit(a.session,aid,'1',{'1-1':'甲','1-2':'乙'},h.seq()); h.quiz.control(h.owner,aid,'close')
    const old=await h.writer.preview(h.owner,aid,'1')
    b.tabs[0].rows[3][2].userEnteredValue={formulaValue:'=1+1'}; h.sheets.save(b)
    await expect(h.writer.confirm(h.owner,aid,'1',old.key,[])).rejects.toThrow('過期')
    expect(h.quiz.view(aid,a.session).questions[0].winningAnswer).toBeUndefined()
    const current=await h.writer.preview(h.owner,aid,'1')
    await expect(h.writer.confirm(h.owner,aid,'1',current.key,[])).rejects.toThrow('同意')
    await h.writer.confirm(h.owner,aid,'1',current.key,[current.slots[2].address])
    expect(h.quiz.view(aid,a.session).questions[0].winningAnswer).toBeDefined()
  } finally {h.db.close()}
})

it('回寫部分成功後重試只補缺格', async () => {
  const h=setup()
  try {
    const b=sample()
    b.tabs[0].rows[2][0]={userEnteredValue:{stringValue:'1-1'}}
    b.tabs[0].rows[3][0]={userEnteredValue:{stringValue:'1-2'}}
    h.sheets.save(b)
    const aid=h.quiz.create(h.owner,'題組'); await h.quiz.import(h.owner,aid,url,1)
    const a=h.member(aid,'100000001'); h.quiz.control(h.owner,aid,'open')
    h.quiz.submit(a.session,aid,'1',{'1-1':'甲','1-2':'乙'},h.seq());h.quiz.control(h.owner,aid,'close')
    const p=await h.writer.preview(h.owner,aid,'1')
    const write=h.sheets.write.bind(h.sheets); let calls=0
    h.sheets.write=async (owner,id,tab,edits)=>{
      calls++
      if(calls===1){await write(owner,id,tab,edits.slice(0,2));throw new Problem('模擬失敗',502)}
      expect(edits).toHaveLength(2)
      await write(owner,id,tab,edits)
    }
    await expect(h.writer.confirm(h.owner,aid,'1',p.key,[])).rejects.toThrow('模擬失敗')
    expect(h.quiz.view(aid,a.session).questions[0].winningAnswer).toBeDefined()
    await h.writer.retry(h.owner,aid,'1')
    expect(h.quiz.view(aid,{teacher:h.owner}).questions[0].progress).toBe('已確認寫入')
    expect(calls).toBe(2)
  } finally {h.db.close()}
})

it('兩組同時送出各取一個順位，學生不得看到他組內容', async () => {
  const h=setup(), app=application({db:h.db,sheets:h.sheets})
  try {
    const b=sample()
    b.tabs[0].rows[2][0]={userEnteredValue:{stringValue:'1-1'}}
    b.tabs[0].rows[3][0]={userEnteredValue:{stringValue:'1-2'}}
    h.sheets.save(b)
    const aid=h.quiz.create(h.owner,'題組'); await h.quiz.import(h.owner,aid,url,1)
    const a=h.member(aid,'100000001'), c=h.member(aid,'100000002')
    h.quiz.control(h.owner,aid,'open')
    const post=(token:string,answer:object)=>app.inject({method:'POST',url:`/api/activities/${aid}/questions/1/submit`,headers:{authorization:'Bearer '+token},payload:{answer}})
    const [first,second]=await Promise.all([post(a.token,{'1-1':'甲','1-2':'甲'}),post(c.token,{'1-1':'乙','1-2':'乙'})])
    expect([first.statusCode,second.statusCode]).toEqual([200,200])
    expect(h.db.all('SELECT rank FROM submissions WHERE aid=? ORDER BY rank',aid)).toEqual([{rank:1},{rank:2}])
    const view=h.quiz.view(aid,a.session).questions[0]
    expect(view).not.toHaveProperty('submissions');expect(view).not.toHaveProperty('winner')
    expect(JSON.stringify(view)).not.toContain('乙')
    h.quiz.control(h.owner,aid,'close')
    expect((await post(a.token,{'1-1':'新','1-2':'新'})).statusCode).toBe(409)
  } finally {await app.close();h.db.close()}
})

it('另一場改寫題組目標後，舊場重試須重新確認', async () => {
  const h=setup()
  try {
    const b=sample()
    b.tabs[0].rows[2][0]={userEnteredValue:{stringValue:'1-1'}}
    b.tabs[0].rows[3][0]={userEnteredValue:{stringValue:'1-2'}}
    h.sheets.save(b)
    const make=async (name:string,leader:string) => {
      const aid=h.quiz.create(h.owner,name);await h.quiz.import(h.owner,aid,url,1)
      const a=h.member(aid,leader);h.quiz.control(h.owner,aid,'open')
      h.quiz.submit(a.session,aid,'1',{'1-1':name,'1-2':name},h.seq());h.quiz.control(h.owner,aid,'close')
      return aid
    }
    const a=await make('甲','100000001'), c=await make('乙','100000002')
    const first=await h.writer.preview(h.owner,a,'1')
    const write=h.sheets.write.bind(h.sheets)
    h.sheets.write=async()=>{throw new Problem('失敗',502)}
    await expect(h.writer.confirm(h.owner,a,'1',first.key,[])).rejects.toThrow('失敗')
    h.sheets.write=write
    const second=await h.writer.preview(h.owner,c,'1')
    await h.writer.confirm(h.owner,c,'1',second.key,[])
    await expect(h.writer.retry(h.owner,a,'1')).rejects.toThrow('重新確認')
    expect(h.quiz.view(a,{teacher:h.owner}).questions[0].progress).toBe('需確認衝突')
  } finally {h.db.close()}
})

it('寫入回應遺失後重啟，核對完整題組且不重寫', async () => {
  const dir=mkdtempSync(join(tmpdir(),'quiz-group-recover-')), file=join(dir,'db.sqlite'), h=setup(file)
  try {
    const b=sample()
    b.tabs[0].rows[2][0]={userEnteredValue:{stringValue:'1-1'}}
    b.tabs[0].rows[3][0]={userEnteredValue:{stringValue:'1-2'}}
    h.sheets.save(b)
    const aid=h.quiz.create(h.owner,'題組');await h.quiz.import(h.owner,aid,url,1)
    const a=h.member(aid,'100000001');h.quiz.control(h.owner,aid,'open')
    h.quiz.submit(a.session,aid,'1',{'1-1':'甲','1-2':'乙'},h.seq());h.quiz.control(h.owner,aid,'close')
    const p=await h.writer.preview(h.owner,aid,'1'), write=h.sheets.write.bind(h.sheets)
    h.sheets.write=async (...args)=>{await write(...args);throw Error('回應遺失')}
    await expect(h.writer.confirm(h.owner,aid,'1',p.key,[])).rejects.toThrow('回應遺失')
    h.db.close()
    const db=new Store(file), sheets=new FixtureSheets(db,sample())
    try {
      let calls=0; sheets.write=async()=>{calls++;throw Error('不得寫入')}
      await new Writeback(db,sheets).recover()
      expect(db.one('SELECT progress FROM questions WHERE aid=? AND q=?',aid,'1')?.progress).toBe('已確認寫入')
      expect(calls).toBe(0)
    } finally {db.close()}
  } finally {if(h.db.sql.isOpen)h.db.close();rmSync(dir,{recursive:true,force:true})}
})
