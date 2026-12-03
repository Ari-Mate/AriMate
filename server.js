const express = require('express');
const Database = require('better-sqlite3');
const path = require('path');

const DAYS = ['월요일', '화요일', '수요일', '목요일', '금요일'];

const db = new Database(path.join(__dirname, 'arimate.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS members (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  grade     INTEGER NOT NULL CHECK (grade IN (1,2,3)),
  class_num TEXT NOT NULL,
  name      TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS weeks (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS days (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  week_id       INTEGER NOT NULL REFERENCES weeks(id) ON DELETE CASCADE,
  day_index     INTEGER NOT NULL CHECK (day_index BETWEEN 0 AND 4),
  date_label    TEXT NOT NULL,
  is_holiday    INTEGER NOT NULL DEFAULT 0,
  holiday_name  TEXT NOT NULL DEFAULT '',
  g1_member_id  INTEGER REFERENCES members(id) ON DELETE SET NULL,
  g2_member_id  INTEGER REFERENCES members(id) ON DELETE SET NULL,
  g1_is_sub     INTEGER NOT NULL DEFAULT 0,
  g2_is_sub     INTEGER NOT NULL DEFAULT 0,
  UNIQUE (week_id, day_index)
);
CREATE TABLE IF NOT EXISTS logs (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  time TEXT NOT NULL
);
`);

// ---------- 초기 샘플 데이터 (DB가 비어있을 때만) ----------
function seed() {
    const { c } = db.prepare('SELECT COUNT(*) AS c FROM members').get();
    if (c > 0) return;

    const samples = [
        [1, '1-1', '박승목'], [1, '1-1', '석준영'], [1, '1-2', '임소리'], [1, '1-2', '권기범'],
        [1, '1-3', '김민서'], [1, '1-3', '강하은'], [1, '1-4', '조윤성'],
        [2, '2-1', '황소윤'], [2, '2-1', '전지훈'], [2, '2-2', '김도윤'], [2, '2-2', '김리원'],
        [2, '2-3', '김준호'], [2, '2-3', '신예진'], [2, '2-4', '권태양'],
        [3, '3-1', '서동현'], [3, '3-2', '송유진'], [3, '3-3', '황준호'],
    ];
    const g1Ids = [4, 5, 1, 2, 3];
    const g2Ids = [11, 12, 8, 9, 10];

    db.transaction(() => {
        const insM = db.prepare('INSERT INTO members (grade, class_num, name) VALUES (?,?,?)');
        samples.forEach(s => insM.run(...s));

        const { lastInsertRowid: weekId } = db.prepare('INSERT INTO weeks (name) VALUES (?)').run('12월 1주차');
        const insD = db.prepare(`INSERT INTO days (week_id, day_index, date_label, g1_member_id, g2_member_id)
                             VALUES (?,?,?,?,?)`);
        DAYS.forEach((_, i) => insD.run(weekId, i, `${7 + i}일`, g1Ids[i], g2Ids[i]));
    })();
}
seed();

// ---------- 유틸 ----------
function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}
const getWeek = db.prepare('SELECT id, name FROM weeks WHERE name = ?');
const getDay = db.prepare('SELECT * FROM days WHERE week_id = ? AND day_index = ?');

function getState() {
    const members = db.prepare(
        'SELECT id, grade, class_num AS classNum, name FROM members ORDER BY grade, id'
    ).all();

    const dayStmt = db.prepare(`
    SELECT d.day_index, d.date_label, d.is_holiday, d.holiday_name, d.g1_is_sub, d.g2_is_sub,
           m1.id AS g1_id, m1.name AS g1_name, m1.class_num AS g1_class,
           m2.id AS g2_id, m2.name AS g2_name, m2.class_num AS g2_class
    FROM days d
    LEFT JOIN members m1 ON m1.id = d.g1_member_id
    LEFT JOIN members m2 ON m2.id = d.g2_member_id
    WHERE d.week_id = ?
    ORDER BY d.day_index
  `);

    const weeks = {};
    db.prepare('SELECT id, name FROM weeks ORDER BY id').all().forEach(w => {
        weeks[w.name] = dayStmt.all(w.id).map(r => ({
            dayIndex: r.day_index,
            dateLabel: r.date_label,
            isHoliday: !!r.is_holiday,
            holidayName: r.holiday_name,
            g1: r.g1_id ? { id: r.g1_id, name: r.g1_name, classNum: r.g1_class, isSub: !!r.g1_is_sub } : null,
            g2: r.g2_id ? { id: r.g2_id, name: r.g2_name, classNum: r.g2_class, isSub: !!r.g2_is_sub } : null,
        }));
    });

    const logs = db.prepare('SELECT text, time FROM logs ORDER BY id DESC').all();
    return { members, weeks, logs };
}

// ---------- 서버 ----------
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 전체 상태 조회
app.get('/api/state', (req, res) => res.json(getState()));

// 멤버 추가 / 삭제
app.post('/api/members', (req, res) => {
    const grade = Number(req.body.grade);
    const classNum = String(req.body.classNum || '').trim();
    const name = String(req.body.name || '').trim();
    if (![1, 2, 3].includes(grade) || !classNum || !name) {
        return res.status(400).json({ error: '학년, 학번/반, 이름을 모두 입력해주세요.' });
    }
    const info = db.prepare('INSERT INTO members (grade, class_num, name) VALUES (?,?,?)').run(grade, classNum, name);
    res.status(201).json({ id: info.lastInsertRowid });
});

app.delete('/api/members/:id', (req, res) => {
    db.prepare('DELETE FROM members WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
});

// 주차 추가
app.post('/api/weeks', (req, res) => {
    const name = String(req.body.name || '').trim();
    const start = parseInt(req.body.startDay, 10) || 1;
    if (!name) return res.status(400).json({ error: '주차 이름을 입력해주세요.' });
    if (getWeek.get(name)) return res.status(409).json({ error: '이미 존재하는 주차입니다.' });

    db.transaction(() => {
        const { lastInsertRowid: weekId } = db.prepare('INSERT INTO weeks (name) VALUES (?)').run(name);
        const ins = db.prepare('INSERT INTO days (week_id, day_index, date_label) VALUES (?,?,?)');
        DAYS.forEach((_, i) => ins.run(weekId, i, `${start + i}일`));
    })();
    res.status(201).json({ ok: true });
});

// 월~금 1:1 랜덤 배정
app.post('/api/weeks/:name/auto-assign', (req, res) => {
    const week = getWeek.get(req.params.name);
    if (!week) return res.status(404).json({ error: '주차를 찾을 수 없습니다.' });

    const byGrade = g => db.prepare('SELECT id FROM members WHERE grade = ?').all(g);
    const m1 = byGrade(1), m2 = byGrade(2);
    if (m1.length < 5 || m2.length < 5) {
        return res.status(400).json({
            error: `월~금 배정을 위해 1학년과 2학년이 각각 최소 5명 이상 필요합니다.\n(현재 1학년: ${m1.length}명, 2학년: ${m2.length}명)`,
        });
    }
    const p1 = shuffle(m1).slice(0, 5), p2 = shuffle(m2).slice(0, 5);
    const upd = db.prepare(`UPDATE days SET g1_member_id=?, g2_member_id=?, g1_is_sub=0, g2_is_sub=0
                          WHERE week_id=? AND day_index=?`);
    db.transaction(() => {
        DAYS.forEach((_, i) => upd.run(p1[i].id, p2[i].id, week.id, i));
    })();
    res.json({ ok: true });
});

// 날짜 라벨 / 휴무 수정
app.patch('/api/weeks/:name/days/:dayIndex', (req, res) => {
    const week = getWeek.get(req.params.name);
    const idx = Number(req.params.dayIndex);
    const day = week && getDay.get(week.id, idx);
    if (!day) return res.status(404).json({ error: '해당 날짜를 찾을 수 없습니다.' });

    const { dateLabel, isHoliday, holidayName } = req.body;
    db.prepare('UPDATE days SET date_label=?, is_holiday=?, holiday_name=? WHERE id=?').run(
        dateLabel !== undefined ? String(dateLabel).trim() || day.date_label : day.date_label,
        isHoliday !== undefined ? (isHoliday ? 1 : 0) : day.is_holiday,
        holidayName !== undefined ? String(holidayName).trim() : day.holiday_name,
        day.id
    );
    res.json({ ok: true });
});

// 대타 지정
app.post('/api/weeks/:name/days/:dayIndex/substitute', (req, res) => {
    const week = getWeek.get(req.params.name);
    const idx = Number(req.params.dayIndex);
    const day = week && getDay.get(week.id, idx);
    if (!day) return res.status(404).json({ error: '해당 날짜를 찾을 수 없습니다.' });

    const grade = Number(req.body.grade);
    if (![1, 2].includes(grade)) return res.status(400).json({ error: '학년이 올바르지 않습니다.' });

    const newMember = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.body.newMemberId));
    if (!newMember || newMember.grade !== grade) {
        return res.status(400).json({ error: '동일 학년의 학생을 선택해주세요.' });
    }
    const oldId = grade === 1 ? day.g1_member_id : day.g2_member_id;
    const old = db.prepare('SELECT name FROM members WHERE id = ?').get(oldId);
    const reason = String(req.body.reason || '').trim() || '개인 사유';

    const col = grade === 1 ? 'g1' : 'g2'; // 화이트리스트 값만 사용
    const time = new Date().toLocaleString('ko-KR', {
        timeZone: 'Asia/Seoul', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    });

    db.transaction(() => {
        db.prepare(`UPDATE days SET ${col}_member_id = ?, ${col}_is_sub = 1 WHERE id = ?`).run(newMember.id, day.id);
        db.prepare('INSERT INTO logs (text, time) VALUES (?, ?)').run(
            `[${week.name} ${DAYS[idx]}] ${grade}학년 ${old ? old.name : '미배정'} → ${newMember.name} 대타 변경 (사유: ${reason})`,
            time
        );
    })();
    res.json({ ok: true });
});

// 대타 기록 초기화
app.delete('/api/logs', (req, res) => {
    db.prepare('DELETE FROM logs').run();
    res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`AriMate running → http://localhost:${PORT}`));