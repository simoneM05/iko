// Plain logic of the panel, without QML: `node Model.test.mjs` runs it.

function pad(n) { return (n < 10 ? "0" : "") + n }

// Built from the parts: adding 24 hours lands on the wrong day across a clock change.
function dayOf(date, addDays) {
  var d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + (addDays || 0))
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate())
}

function timeOf(date) { return pad(date.getHours()) + ":" + pad(date.getMinutes()) }

// "9", "930", "9:30", "9.30" and "09:30" are times; "" is no time; anything else is null.
function parseTime(text) {
  var s = String(text).trim()
  if (s === "") return ""
  var m = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(s) || /^(\d{1,2})(\d{2})$/.exec(s)
  if (!m) return null
  var h = Number(m[1]), min = Number(m[2] || 0)
  return h < 24 && min < 60 ? pad(h) + ":" + pad(min) : null
}

// What a reminder starts from: the next full hour, or 09:00 on another day.
function reminderStart(day, now) {
  var next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1)
  if (!day || day === dayOf(next)) return { day: dayOf(next), time: timeOf(next) }
  return { day: day, time: "09:00" }
}

// Six weeks from the Monday on or before the 1st, so the panel never changes height.
function monthDays(year, month) {
  var lead = (new Date(year, month, 1).getDay() + 6) % 7
  var days = []
  for (var i = 0; i < 42; i++) {
    var d = new Date(year, month, 1 - lead + i)
    days.push({ day: dayOf(d), label: String(d.getDate()), inMonth: d.getMonth() === month })
  }
  return days
}

// The week that starts today: the days one click away.
function nextDays(now) {
  var days = []
  for (var i = 0; i < 7; i++) days.push(dayOf(now, i))
  return days
}

function isOpen(task) { return task.doneAt === null }

function isOverdue(task, now) {
  if (!isOpen(task) || !task.dueDay) return false
  var today = dayOf(now)
  return task.dueDay < today || (task.dueDay === today && !!task.dueTime && task.dueTime < timeOf(now))
}

// Open and due today or earlier: the number beside the bar icon.
function dueCount(tasks, now) {
  var today = dayOf(now)
  return tasks.filter(function(t) { return isOpen(t) && t.dueDay && t.dueDay <= today }).length
}

// Days with something still to do, as keys: the dots under the days.
function busyDays(tasks) {
  var days = {}
  tasks.forEach(function(t) { if (isOpen(t) && t.dueDay) days[t.dueDay] = true })
  return days
}

// Ids that were not in the list before: the rows that come in moving.
function newIds(before, after) {
  var fresh = {}
  after.forEach(function(t) {
    if (!before.some(function(b) { return b.id === t.id })) fresh[t.id] = true
  })
  return fresh
}

// A reminder whose moment has come and that nobody has shown yet.
function hasDueReminder(tasks, now) {
  var stamp = dayOf(now) + " " + timeOf(now)
  return tasks.some(function(t) {
    return t.kind === "reminder" && isOpen(t) && t.notifiedAt === null && t.dueDay + " " + t.dueTime <= stamp
  })
}

// Thock checks every 20 seconds. The bar looks 25 seconds into each minute, so
// an open Thock shows the reminder first (its notification opens the page).
function msToNextCheck(now) {
  var ms = 25000 - (now.getSeconds() * 1000 + now.getMilliseconds())
  return ms > 0 ? ms : ms + 60000
}

// omarchy-notification-send reads a description that looks like an option as one.
function notificationBody(text) { return text.charAt(0) === "-" ? " " + text : text }

var WORDS = {
  en: {
    tooltip: "New task or reminder", reminder: "Reminder",
    taskHint: "What is there to do?", reminderHint: "What should I remind you of?",
    today: "Today", tomorrow: "Tomorrow", otherDay: "Other day", time: "Time", add: "Add",
    empty: "Nothing to do", done: "Done", more: "%1 more in Thock",
    setup: "Set the path of Thock in this widget's settings.",
    failed: "Thock did not answer.",
    TASK_TEXT_EMPTY: "Write what there is to do.",
    TASK_TEXT_TOO_LONG: "The text is too long.",
    TASK_DAY_INVALID: "This day does not exist.",
    TASK_TIME_INVALID: "Write the time as 9:30.",
    TASK_DAY_MISSING: "A time needs a day.",
    TASK_REMINDER_NEEDS_WHEN: "A reminder needs a day and a time.",
    TASK_REMINDER_PAST: "This day and time have already passed.",
    TASK_NOT_FOUND: "This one was already deleted."
  },
  it: {
    tooltip: "Nuovo task o promemoria", reminder: "Promemoria",
    taskHint: "Cosa c'è da fare?", reminderHint: "Cosa devo ricordarti?",
    today: "Oggi", tomorrow: "Domani", otherDay: "Altro giorno", time: "Ora", add: "Aggiungi",
    empty: "Niente da fare", done: "Fatto", more: "Altri %1 in Thock",
    setup: "Imposta il percorso di Thock nelle impostazioni di questo widget.",
    failed: "Thock non ha risposto.",
    TASK_TEXT_EMPTY: "Scrivi cosa c'è da fare.",
    TASK_TEXT_TOO_LONG: "Il testo è troppo lungo.",
    TASK_DAY_INVALID: "Questo giorno non esiste.",
    TASK_TIME_INVALID: "Scrivi l'ora così: 9:30.",
    TASK_DAY_MISSING: "Per l'ora serve anche il giorno.",
    TASK_REMINDER_NEEDS_WHEN: "Un promemoria ha bisogno di giorno e ora.",
    TASK_REMINDER_PAST: "Giorno e ora sono già passati.",
    TASK_NOT_FOUND: "Era già stato eliminato."
  }
}

function words(language) { return String(language).slice(0, 2) === "it" ? WORDS.it : WORDS.en }

// Only the known codes are shown; anything else on stderr is a program's log.
function errorText(stderr, w) {
  var code = String(stderr).trim().split("\n").pop()
  return /^TASK_[A-Z_]+$/.test(code) && w[code] ? w[code] : w.failed
}
