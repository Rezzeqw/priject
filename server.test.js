const test = require('node:test')
const assert = require('node:assert/strict')
const createServer = require('./server')
test('Въезд, обе ошибки и повторное использование места', async t => {
  const server = createServer(':memory:')
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const api = 'http://127.0.0.1:' + server.address().port + '/api/'
  async function post(route, plate) {
    const res = await fetch(api + route, {method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({spot:'A01',plate})})
    return [res.status,(await res.json()).message]
  }
  for (const plate of [undefined, '', '   ']) {
    assert.deepEqual(await post('entry', plate), [400,'Введите номер'])
  }
  assert.equal((await post('entry','01 A 123 BC'))[0],201)
  assert.deepEqual(await post('entry','01 B 222 BB'), [400,'Место занято'])
  const spots = await (await fetch(api+'spots')).json()
  assert.equal(spots[0].plate,'01 A 123 BC')
  assert.equal((await post('exit'))[0],200)
  const pair = await Promise.all(['ONE','TWO'].map(p => post('entry',p)))
  assert.deepEqual(pair.map(a=>a[0]).sort(),[201,400])
})

test('Настройки, защита занятых мест и сохранение после перезапуска', async t => {
  const fs = require('node:fs')
  const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'parking-'))
  let server, api
  async function start() {
    server = createServer(dir + '/test.sqlite')
    await new Promise(resolve => server.listen(0,'127.0.0.1', resolve))
    api = 'http://127.0.0.1:' + server.address().port + '/api/'
  }
  const stop = () => new Promise(resolve => server.close(resolve))
  await start()
  t.after(async () => { await stop(); fs.rmSync(dir,{recursive:true}) })
  const list = async () => (await fetch(api+'spots')).json()
  const post = async (path,data) => (await fetch(api+path,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
  })).status
  const resize = count => post('settings',{count})
  for (const n of [0,100,2.5,null]) assert.equal(await resize(n),400)
  assert.equal((await list()).length,12)
  assert.equal(await resize(16),200)
  assert.equal((await list()).length,16)
  for (const spot of ['A01','A16']) assert.equal(await post('entry',{spot,plate:spot+'CAR'}),201)
  assert.equal(await resize(5),200)
  const kept = await list()
  assert.deepEqual(kept.map(s=>s.id),['A01','A02','A03','A04','A16'])
  assert.equal(await resize(1),400)
  assert.deepEqual(await list(),kept)
  await stop()
  await start()
  assert.deepEqual(await list(),kept)
  assert.equal(await resize(16),200)
  assert.equal((await list())[15].plate,'A16CAR')
})
