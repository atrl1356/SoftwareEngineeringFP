import { test, expect } from './browser-fixture'
import { sample, url } from './support'

test('學生整組送答，教師整組預覽並回寫', async ({ browser, env }) => {
  const book = sample()
  book.tabs[0].rows[2][0] = {userEnteredValue:{stringValue:'1-1'}}
  book.tabs[0].rows[3][0] = {userEnteredValue:{stringValue:'1-2'}}
  env.sheets.save(book)
  const aid = env.quiz.create(env.owner, '題組測試')
  await env.quiz.import(env.owner, aid, url, 1)
  const student = env.member(aid, '100000001')
  const tc = await browser.newContext(), sc = await browser.newContext()
  try {
    await tc.addInitScript((token) => localStorage.setItem('quiz-teacher',token), env.db.login(env.owner,env.password))
    await sc.addInitScript((v) => {localStorage.setItem('quiz-activity',v.aid);localStorage.setItem('quiz-student:'+v.aid,v.token)}, {aid,token:student.token})
    const t=await tc.newPage(), s=await sc.newPage()
    await t.goto(env.origin+'/?role=teacher'); await t.locator('.activity').first().click()
    await s.goto(env.origin)
    await t.getByRole('button',{name:'開放搶答'}).click()
    const group=s.locator('[data-q="1"]')
    await expect(group.getByLabel('第 1-1 小題')).toBeVisible()
    await group.getByLabel('第 1-1 小題').fill('CPU')
    await group.getByRole('button',{name:'送出答案'}).click()
    await expect(s.getByRole('alert')).toContainText('所有小題')
    await group.getByLabel('第 1-2 小題').fill('記憶體')
    await group.getByRole('button',{name:'送出答案'}).click()
    await expect(group).toContainText('1-2：記憶體')
    await t.getByRole('button',{name:'結束整場'}).click()
    await t.getByRole('button',{name:'預覽題組'}).click()
    await expect(t.locator('.slot')).toHaveCount(4)
    await t.getByRole('button',{name:'確認回寫'}).click()
    await expect(group).toContainText('公布勝答')
    const saved=await env.sheets.read(env.owner,book.id)
    expect(saved.tabs[0].rows[3][2].userEnteredValue).toEqual({stringValue:'記憶體'})
  } finally {await tc.close();await sc.close()}
})
