const DAYS = ['월요일', '화요일', '수요일', '목요일', '금요일'];

let appData = { members: [], weeks: {}, logs: [] };
let currentWeek = null;
let selectedGrade = 1;
let subTarget = null; // { dayIndex, grade, oldStudent }

// DOM 요소
const navBtns = document.querySelectorAll('.nav-btn');
const tabContents = document.querySelectorAll('.tab-content');
const weekSelect = document.getElementById('week-select');
const weekGrid = document.getElementById('week-grid');
const currentWeekTitle = document.getElementById('current-week-title');
const subLogList = document.getElementById('sub-log-list');

const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- API ----------
async function api(method, url, body) {
    const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '서버 오류가 발생했습니다.');
    return data;
}

async function loadState() {
    appData = await api('GET', '/api/state');
    const names = Object.keys(appData.weeks);
    if (!currentWeek || !appData.weeks[currentWeek]) currentWeek = names[0] || null;
}

// 서버 요청 → 상태 재로드 → 화면 갱신
async function run(action) {
    try {
        await action();
        await loadState();
        renderAll();
    } catch (e) {
        alert(e.message);
    }
}

function renderAll() {
    renderWeekSelect();
    renderCalendar();
    renderLogs();
    renderMembers();
}

async function init() {
    setupEventListeners();
    try {
        await loadState();
        renderAll();
    } catch (e) {
        alert('서버에 연결할 수 없습니다. node server.js 가 실행 중인지 확인하세요.');
    }
}

// ---------- 이벤트 ----------
function setupEventListeners() {
    // 상단 탭 전환
    navBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            navBtns.forEach(b => b.classList.remove('active'));
            tabContents.forEach(t => t.classList.remove('active'));
            btn.classList.add('active');
            document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
        });
    });

    // 주차 선택
    weekSelect.addEventListener('change', e => {
        currentWeek = e.target.value;
        renderCalendar();
    });

    // 새 주차 추가
    document.getElementById('add-week-btn').addEventListener('click', () => {
        const name = prompt('새로 추가할 주차 이름을 입력하세요 (예: 12월 2주차):');
        if (!name || !name.trim()) return;
        const startDay = prompt('월요일의 날짜(숫자)를 입력하세요 (예: 14):', '14');
        if (startDay === null) return;

        run(async () => {
            await api('POST', '/api/weeks', { name: name.trim(), startDay });
            currentWeek = name.trim();
        });
    });

    // 월~금 1:1 랜덤 배정
    document.getElementById('auto-assign-btn').addEventListener('click', () => {
        if (!currentWeek) return alert('먼저 주차를 추가해주세요.');
        run(() => api('POST', `/api/weeks/${encodeURIComponent(currentWeek)}/auto-assign`));
    });

    // 대타 기록 초기화
    document.getElementById('clear-log-btn').addEventListener('click', () => {
        if (confirm('대타 변경 기록을 모두 삭제하시겠습니까?')) {
            run(() => api('DELETE', '/api/logs'));
        }
    });

    // 학년 탭 전환
    document.querySelectorAll('.grade-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.grade-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            selectedGrade = parseInt(btn.dataset.grade);
            renderMembers();
        });
    });

    // 멤버 추가
    document.getElementById('add-member-form').addEventListener('submit', e => {
        e.preventDefault();
        const classInput = document.getElementById('member-class');
        const nameInput = document.getElementById('member-name');
        run(async () => {
            await api('POST', '/api/members', {
                grade: selectedGrade,
                classNum: classInput.value,
                name: nameInput.value
            });
            classInput.value = '';
            nameInput.value = '';
        });
    });

    // 주간표 클릭 (이벤트 위임)
    weekGrid.addEventListener('click', e => {
        const el = e.target.closest('[data-action]');
        if (!el) return;
        const dayIndex = Number(el.dataset.day);
        const action = el.dataset.action;

        if (action === 'sub') openSubModal(dayIndex, Number(el.dataset.grade));
        if (action === 'date') editDateLabel(dayIndex);
        if (action === 'holiday') toggleHoliday(dayIndex);
    });

    // 대타 모달
    document.getElementById('cancel-sub-btn').addEventListener('click', closeSubModal);
    document.getElementById('confirm-sub-btn').addEventListener('click', confirmSubstitution);
}

// ---------- 렌더링 ----------
function renderWeekSelect() {
    weekSelect.innerHTML = '';
    Object.keys(appData.weeks).forEach(week => {
        const opt = document.createElement('option');
        opt.value = week;
        opt.textContent = week;
        if (week === currentWeek) opt.selected = true;
        weekSelect.appendChild(opt);
    });
}

function slotHtml(student, grade, dayIndex) {
    if (!student) {
        return `<button class="slot slot-empty" data-action="sub" data-day="${dayIndex}" data-grade="${grade}" disabled>
                  <span class="grade-dot g${grade}">${grade}</span><span class="slot-name">미배정</span>
                </button>`;
    }
    return `
      <button class="slot g${grade}" data-action="sub" data-day="${dayIndex}" data-grade="${grade}"
              title="클릭하여 ${grade}학년 대타 지정">
        <span class="grade-dot g${grade}">${grade}학년</span>
        <span class="slot-name">${esc(student.name)}</span>
        ${student.isSub ? '<span class="sub-tag">대타</span>' : ''}
      </button>`;
}

function renderCalendar() {
    currentWeekTitle.textContent = currentWeek
        ? `${currentWeek} 아리소리 매점 당번표`
        : '주차를 추가해주세요';

    const days = appData.weeks[currentWeek] || [];
    if (days.length === 0) {
        weekGrid.innerHTML = `<div class="empty-state">배정된 데이터가 없습니다. 상단의 [+ 새 주차 추가] 버튼을 눌러주세요.</div>`;
        return;
    }

    weekGrid.innerHTML = days.map(d => `
      <article class="day-card ${d.isHoliday ? 'is-holiday' : ''}">
        <header class="day-head">
          <span class="day-name">${DAYS[d.dayIndex]}</span>
          <button class="holiday-toggle" data-action="holiday" data-day="${d.dayIndex}">
            ${d.isHoliday ? '운영으로 변경' : '휴무 설정'}
          </button>
        </header>
        <button class="day-date" data-action="date" data-day="${d.dayIndex}" title="클릭해서 날짜 수정">
          ${esc(d.dateLabel)}
        </button>
        <div class="day-body">
          ${d.isHoliday
            ? `<div class="holiday-body"><span class="holiday-text">${esc(d.holidayName || '휴무')}</span></div>`
            : slotHtml(d.g1, 1, d.dayIndex) + slotHtml(d.g2, 2, d.dayIndex)}
        </div>
      </article>
    `).join('');
}

function renderLogs() {
    if (appData.logs.length === 0) {
        subLogList.innerHTML = '<li class="empty-log">아직 대타 변경 기록이 없습니다.</li>';
        return;
    }
    subLogList.innerHTML = appData.logs.map(log => `
      <li>
        <span>${esc(log.text)}</span>
        <small style="color:#94a3b8">${esc(log.time)}</small>
      </li>
    `).join('');
}

function renderMembers() {
    const filtered = appData.members.filter(m => m.grade === selectedGrade);
    document.getElementById('member-count-text').textContent = `${selectedGrade}학년 총 ${filtered.length}명`;

    const memberList = document.getElementById('member-list');
    if (filtered.length === 0) {
        memberList.innerHTML = `<p style="color:#64748b; grid-column: 1/-1;">등록된 ${selectedGrade}학년 멤버가 없습니다.</p>`;
        return;
    }
    memberList.innerHTML = filtered.map(m => `
      <div class="member-card">
        <div>
          <strong>${esc(m.name)}</strong>
          <span style="color:#64748b; font-size:0.85rem; margin-left:6px;">${esc(m.classNum)}</span>
        </div>
        <button class="del-btn" onclick="deleteMember(${m.id})">삭제</button>
      </div>
    `).join('');
}

// ---------- 동작 ----------
function editDateLabel(dayIndex) {
    const day = appData.weeks[currentWeek][dayIndex];
    const label = prompt('표시할 날짜를 입력하세요 (예: 14일):', day.dateLabel);
    if (!label || !label.trim()) return;
    run(() => api('PATCH', `/api/weeks/${encodeURIComponent(currentWeek)}/days/${dayIndex}`, { dateLabel: label }));
}

function toggleHoliday(dayIndex) {
    const day = appData.weeks[currentWeek][dayIndex];
    let body;
    if (!day.isHoliday) {
        const name = prompt('휴무 사유를 입력하세요 (예: 추석, 개교기념일, 공휴일):', '휴무');
        if (name === null) return;
        body = { isHoliday: true, holidayName: name.trim() || '휴무' };
    } else {
        body = { isHoliday: false, holidayName: '' };
    }
    run(() => api('PATCH', `/api/weeks/${encodeURIComponent(currentWeek)}/days/${dayIndex}`, body));
}

function openSubModal(dayIndex, grade) {
    const daysData = appData.weeks[currentWeek];
    const dayObj = daysData[dayIndex];
    const currentStudent = grade === 1 ? dayObj.g1 : dayObj.g2;
    if (!currentStudent) return;

    subTarget = { dayIndex, grade, oldStudent: currentStudent };

    document.getElementById('sub-modal-desc').textContent =
        `${currentWeek} ${DAYS[dayIndex]}(${dayObj.dateLabel}) [${grade}학년 ${currentStudent.name}] 학생의 대타를 지정합니다.`;

    // 이번 주에 이미 배정된 학생 제외
    const assignedIds = new Set();
    daysData.forEach(d => {
        if (!d.isHoliday) {
            if (d.g1) assignedIds.add(d.g1.id);
            if (d.g2) assignedIds.add(d.g2.id);
        }
    });

    const candidates = appData.members.filter(m => m.grade === grade && !assignedIds.has(m.id));
    const select = document.getElementById('sub-member-select');

    select.innerHTML = candidates.length === 0
        ? `<option value="">교체 가능한 동일 학년 여유 인원이 없습니다</option>`
        : candidates.map(c => `<option value="${c.id}">${esc(c.classNum)} ${esc(c.name)}</option>`).join('');

    document.getElementById('sub-reason').value = '';
    document.getElementById('sub-modal').classList.remove('hidden');
}

function closeSubModal() {
    document.getElementById('sub-modal').classList.add('hidden');
    subTarget = null;
}

function confirmSubstitution() {
    if (!subTarget) return;
    const newMemberId = document.getElementById('sub-member-select').value;
    if (!newMemberId) return alert('대타 뛸 학생을 선택해주세요.');

    const reason = document.getElementById('sub-reason').value;
    const { dayIndex, grade } = subTarget;

    run(async () => {
        await api('POST', `/api/weeks/${encodeURIComponent(currentWeek)}/days/${dayIndex}/substitute`,
            { grade, newMemberId, reason });
        closeSubModal();
    });
}

window.deleteMember = function (id) {
    if (confirm('이 멤버를 삭제하시겠습니까?\n(이미 배정된 칸은 "미배정"으로 바뀝니다)')) {
        run(() => api('DELETE', `/api/members/${id}`));
    }
};

init();