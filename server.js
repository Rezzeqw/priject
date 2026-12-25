const http = require('node:http')
const fs = require('node:fs')
const { DatabaseSync } = require('node:sqlite')

function createServer(file = __dirname + '/parking.sqlite') {
  const db = new DatabaseSync(file)
  db.exec('CREATE TABLE IF NOT EXISTS spots (id TEXT PRIMARY KEY, plate TEXT, arrival INTEGER)')
  const add = db.prepare('INSERT OR IGNORE INTO spots (id) VALUES (?)')
  if (!db.prepare('SELECT 1 FROM spots LIMIT 1').get()) {
    for (let i = 1; i <= 12; i++) add.run('A' + String(i).padStart(2, '0'))

  }

  function resize(count) {
    if (!Number.isInteger(count) || count < 1 || count > 99) {
      return [400, 'Укажите целое число от 1 до 99']
    }
    db.exec('BEGIN IMMEDIATE')
    try {
      const rows = db.prepare('SELECT id, plate FROM spots ORDER BY id DESC').all()
      const free = rows.filter(row => row.plate === null)
      const remove = rows.length - count
      if (remove > free.length) {
        db.exec('ROLLBACK')
        return [400, 'Занятое место убрать нельзя. Сейчас занято мест — ' + (rows.length - free.length)]
      }
      const del = db.prepare('DELETE FROM spots WHERE id = ? AND plate IS NULL')
      for (let i = 0; i < remove; i++) {
        if (del.run(free[i].id).changes !== 1) throw Error('Не удалось удалить место')
      }
      const ids = new Set(rows.map(row => row.id))
      for (let n = 1; ids.size < count; n++) {
        const id = 'A' + String(n).padStart(2, '0')
        if (!ids.has(id)) {
          add.run(id)
          ids.add(id)
        }
      }
      db.exec('COMMIT')
      return [200, 'Количество мест сохранено: ' + count]
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  const server = http.createServer(async (req, res) => {
    function send(status, message) {
      res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control':'no-store'})
      res.end(JSON.stringify(typeof message === 'string' ? {message} : message))
    }
    try {
      if (req.method === 'GET' && req.url === '/') {
        res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'})
        return res.end(fs.readFileSync(__dirname + '/public/index.html'))
      }
      if (req.method === 'GET' && req.url === '/api/spots') {
        return send(200, db.prepare('SELECT * FROM spots ORDER BY id').all())
      }
      if (req.method !== 'POST' || !['/api/entry','/api/exit','/api/settings'].includes(req.url)) {
        return send(404, 'Маршрут не найден')
      }
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(400, 'Нужен JSON')
      let body = ''
      req.setEncoding('utf8')
      for await (const part of req) {
        body += part
        if (body.length > 4096) return send(413, 'Слишком большой запрос')
      }
      let data
      try { data = JSON.parse(body) } catch { return send(400, 'Неверный JSON') }
      if (req.url === '/api/settings') return send(...resize(data?.count))
      const id = data?.spot
      if (typeof id !== 'string') return send(400, 'Выберите место')
      const spot = db.prepare('SELECT id, plate FROM spots WHERE id = ?').get(id)
      if (!spot) return send(404, 'Место не найдено')

      if (req.url === '/api/entry') {
        const plate = typeof data.plate === 'string' ? data.plate.trim().toUpperCase() : ''
        if (!plate) return send(400, 'Введите номер')
        if (plate.length > 16) return send(400, 'Слишком длинный номер')
        if (spot.plate !== null) return send(400, 'Место занято')
        const result = db.prepare('UPDATE spots SET plate = ?, arrival = ? WHERE id = ? AND plate IS NULL')
          .run(plate, Date.now(), id)
        if (!result.changes) return send(400, 'Место занято')
        return send(201, 'Въезд зарегистрирован')
      }
      const result = db.prepare('UPDATE spots SET plate = NULL, arrival = NULL WHERE id = ? AND plate IS NOT NULL').run(id)
      if (!result.changes) return send(400, 'Место уже свободно')
      send(200, 'Выезд подтверждён')
    } catch (error) {
      console.error(error)
      send(500, 'Ошибка сервера')
    }
  })
  server.on('close', () => db.close())
  return server
}

if (require.main === module) {
  createServer().listen(3100, '127.0.0.1', () => console.log('http://127.0.0.1:3100'))
}
module.exports = createServer
