import QtQuick
import QtQuick.Layouts
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

// A bar button to add a task or a reminder to Thock, and to tick off the open
// ones. Everything goes through `thock --tasks`, which owns the database and
// its rules; what the user types is one argument, never part of a shell line.
Panel {
  id: root
  moduleName: "thock.tasks"
  ipcTarget: "thock.tasks"
  manageIpc: false

  readonly property string command: String(setting("command", ""))
  readonly property var w: Model.words(setting("language", "") || Commons.I18n.language)
  readonly property var formatLocale: Qt.locale(setting("language", "") === "it" ? "it-IT" : Commons.I18n.formatLocale)
  readonly property color foreground: bar ? bar.foreground : Commons.Color.foreground
  readonly property color urgent: bar ? bar.urgent : Commons.Color.urgent
  readonly property color dim: Qt.darker(foreground, 1.55)
  readonly property string fontFamily: bar ? bar.fontFamily : Style.font.family
  readonly property int maxRows: 8
  readonly property int rowHeight: Style.space(32)
  readonly property string today: Model.dayOf(now)

  // ---- state
  property var tasks: []
  property date now: new Date()
  property string error: ""
  readonly property var openTasks: tasks.filter(function(t) { return t.doneAt === null })
  readonly property var busy: Model.busyDays(tasks)
  readonly property int dueCount: Model.dueCount(tasks, now)

  // The form
  property string kind: "task"
  property string day: ""
  property bool calendarOpen: false
  // Day, time and reminder come out once there is something to set them on.
  readonly property bool writing: form !== null && (form.text.text.trim() !== "" || day !== "" || kind === "reminder")

  // Rows on the move, by id: just added, just ticked, folding away.
  property var fresh: ({})
  property var ticked: ({})
  property var leaving: ({})
  property int calendarYear: now.getFullYear()
  property int calendarMonth: now.getMonth()

  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  // ---- talking to Thock: one call at a time, in order
  property var queue: []
  property var current: null

  function call(args, then) {
    if (command === "") { error = w.setup; return }
    queue = queue.concat([{ args: args, then: then }])
    next()
  }

  function next() {
    if (current || queue.length === 0) return
    current = queue[0]
    queue = queue.slice(1)
    thock.command = [command, "--tasks"].concat(current.args)
    thock.running = true
    watchdog.restart()
  }

  function finished(ok, out, err) {
    if (!current) return
    watchdog.stop()
    var then = current.then
    current = null
    var value = null
    try { value = ok ? JSON.parse(out || "null") : null } catch (e) { ok = false }
    if (!ok) error = Model.errorText(err, w)
    if (then) then(ok, value)
    next()
  }

  Process {
    id: thock
    stdout: StdioCollector { id: out; waitForEnd: true }
    stderr: StdioCollector { id: err; waitForEnd: true }
    onExited: function(exitCode) { root.finished(exitCode === 0, String(out.text), String(err.text)) }
  }

  // A program that cannot start never exits, and a version of Thock without
  // tasks would open its window and stay: stop our own child, then go on.
  Timer {
    id: watchdog
    interval: 8000
    onTriggered: {
      thock.running = false
      root.finished(false, "", "")
    }
  }

  property bool loaded: false
  property bool saving: false

  function reload(then) {
    call(["list"], function(ok, list) {
      now = new Date()
      // The same list again must not rebuild the rows.
      if (ok && JSON.stringify(list) !== JSON.stringify(tasks)) {
        fresh = opened && loaded ? Model.newIds(tasks, list) : ({})
        tasks = list
      }
      if (ok) loaded = true
      if (then) then(ok)
    })
  }

  function submit() {
    if (!form || saving) return
    var time = Model.parseTime(form.time.text)
    if (form.text.text.trim() === "") { error = w.TASK_TEXT_EMPTY; return }
    if (time === null) { error = w.TASK_TIME_INVALID; return }
    error = ""
    var input = { kind: kind, text: form.text.text, dueDay: day || null, dueTime: time || null }
    saving = true
    call(["add", JSON.stringify(input)], function(ok) {
      if (!ok) { saving = false; return }
      // The form folds as the new row comes in: one movement, not two.
      reload(function() {
        saving = false
        form.text.text = ""
        form.time.text = ""
        kind = "task"
        day = ""
        calendarOpen = false
      })
    })
  }

  function setDone(task) {
    error = ""
    if (ticked[task.id]) return
    ticked = withId(ticked, task.id)
    resume()
    call(["done", JSON.stringify({ id: task.id, done: true })], function(ok) {
      if (ok) { farewell.phase = 0; farewell.restart(); return }
      ticked = ({})
      leaving = ({})
      reload()
    })
  }

  function withId(set, id) {
    var next = Object.assign({}, set)
    next[id] = true
    return next
  }

  // A ticked row stays struck out for a moment, folds away, and only then the
  // list is read again. Ticking another one meanwhile starts the wait again.
  Timer {
    id: farewell
    property int phase: 0
    interval: phase === 0 ? 260 : 220
    onTriggered: {
      if (phase === 0) {
        root.leaving = root.ticked
        phase = 1
        restart()
        return
      }
      root.reload(function() {
        if (farewell.running) return
        root.ticked = ({})
        root.leaving = ({})
      })
    }
  }

  // Back to the text after a choice, so that Enter always saves.
  function resume() { if (form) form.text.forceActiveFocus() }

  function edited() { if (command !== "") error = "" }

  function pickKind(value) {
    kind = value
    resume()
    if (value !== "reminder") return
    if (form.time.text !== "" && day !== "") return
    var start = Model.reminderStart(day, new Date())
    day = start.day
    if (form.time.text === "") form.time.text = start.time
  }

  // The chosen day again means no day.
  function pickDay(value) {
    calendarOpen = false
    day = day === value ? "" : value
    resume()
  }

  function toggleCalendar() {
    var from = day === "" ? new Date() : new Date(day + "T12:00:00")
    calendarYear = from.getFullYear()
    calendarMonth = from.getMonth()
    calendarOpen = !calendarOpen
  }

  function moveMonth(step) {
    var d = new Date(calendarYear, calendarMonth + step, 1)
    calendarYear = d.getFullYear()
    calendarMonth = d.getMonth()
  }

  function dayText(value) {
    if (value === Model.dayOf(now)) return w.today
    if (value === Model.dayOf(now, 1)) return w.tomorrow
    var d = new Date(value + "T12:00:00")
    return d.toLocaleDateString(formatLocale, d.getFullYear() === now.getFullYear() ? "ddd d MMM" : "d MMM yyyy")
  }

  function whenText(task) {
    if (!task.dueDay) return ""
    return dayText(task.dueDay) + (task.dueTime ? " " + task.dueTime : "")
  }

  // ---- reminders
  // The list is read again each minute because Thock's window writes it too.
  // Claiming gives a reminder to one caller only, so it is never shown twice.
  Timer {
    id: clock
    running: root.command !== ""
    interval: Model.msToNextCheck(new Date())
    onTriggered: {
      root.checkReminders()
      interval = Model.msToNextCheck(new Date())
      restart()
    }
  }

  function checkReminders() {
    reload(function(ok) {
      if (!ok || !Model.hasDueReminder(tasks, now)) return
      call(["claim"], function(claimed, due) {
        if (!claimed) return
        due.forEach(function(task) {
          Quickshell.execDetached(["omarchy-notification-send", "-g", "󰂚", "--app-name", "Thock", w.reminder, Model.notificationBody(task.text)])
        })
        reload()
      })
    })
  }

  onCommandChanged: if (command !== "") { error = ""; reload() }
  Component.onCompleted: if (command !== "" && tasks.length === 0) reload()
  onOpenedChanged: {
    if (!opened) { calendarOpen = false; return }
    now = new Date()
    error = command === "" ? w.setup : ""
    if (command !== "") reload()
    Qt.callLater(function() { if (form) form.text.forceActiveFocus() })
  }

  // omarchy-shell thock.tasks toggle — for a key binding.
  IpcHandler {
    target: root.ipcTarget
    function open(): void { root.open() }
    function close(): void { root.close() }
    function toggle(): void { root.toggle() }
  }

  BarIconButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: "󰗡"
    labelText: root.dueCount > 0 && !vertical ? String(root.dueCount) : ""
    slotSize: Style.bar.iconSlot * (labelText !== "" && !vertical ? 1.6 : 1)
    tooltipText: root.w.tooltip
    onPressed: function() { root.toggle() }
  }

  property Item form: null

  component Move: NumberAnimation {
    duration: Style.duration(200)
    easing.type: Easing.Bezier
    easing.bezierCurve: Style.easeOut
  }

  // Unfolds what it holds. `target` is the height it is moving to.
  component Reveal: Item {
    id: reveal
    property bool shown: false
    default property alias body: holder.data
    readonly property real target: shown ? holder.childrenRect.height : 0
    width: parent ? parent.width : 0
    height: target
    visible: shown || height > 0
    enabled: shown
    opacity: shown ? 1 : 0
    clip: true
    Behavior on height { Move {} }
    Behavior on opacity { Move {} }
    Item { id: holder; width: parent.width; height: childrenRect.height }
  }

  component Label: Text {
    textFormat: Text.PlainText
    color: root.foreground
    font.family: root.fontFamily
    font.pixelSize: Style.font.body
  }

  // A small control without a box.
  component Chip: Button {
    focusable: true
    foreground: root.foreground
    fontFamily: root.fontFamily
    horizontalPadding: Style.spacing.lg
    verticalPadding: Style.spacing.sm
  }

  KeyboardPanel {
    id: panel
    anchorItem: button
    owner: root
    bar: root.bar
    open: root.opened
    focusTarget: root.form ? root.form.text : null
    contentWidth: panel.fittedContentWidth(Style.space(400))
    // Where the content is going, not where it is: the card moves along with it.
    contentHeight: panel.fittedContentHeight(column.targetHeight, Style.space(640))

    Flickable {
      anchors.fill: parent
      contentWidth: width
      contentHeight: column.height
      clip: true
      interactive: contentHeight > height
      boundsBehavior: Flickable.StopAtBounds

      Column {
        id: column
        property alias text: textField
        property alias time: timeField
        readonly property real targetHeight: writeRow.height + options.target + month.target + problem.target + list.target
        width: parent.width
        Component.onCompleted: root.form = column
        Keys.onEscapePressed: root.close()

        // ---- write
        Item {
          id: writeRow
          width: parent.width
          height: textField.height + Style.spacing.sm

          Label {
            id: plus
            anchors.verticalCenter: textField.verticalCenter
            text: "󰐕"
            color: root.writing ? root.foreground : root.dim
            font.pixelSize: Style.font.iconLarge
            rotation: root.writing ? 90 : 0
            Behavior on rotation { Move {} }
          }
          TextField {
            id: textField
            anchors.left: plus.right
            anchors.right: addButton.left
            horizontalPadding: Style.spacing.lg
            foreground: root.foreground
            font.family: root.fontFamily
            font.pixelSize: Style.font.title
            maximumLength: 2000
            placeholderText: root.kind === "reminder" ? root.w.reminderHint : root.w.taskHint
            background: Item {}
            onTextEdited: root.edited()
            onAccepted: root.submit()
          }
          Chip {
            id: addButton
            anchors.right: parent.right
            anchors.verticalCenter: textField.verticalCenter
            iconText: "󰌑"
            tooltipText: root.w.add
            enabled: root.writing && root.command !== ""
            opacity: enabled ? 1 : 0
            Behavior on opacity { Move {} }
            onClicked: root.submit()
          }
        }

        // ---- when
        Reveal {
          id: options
          shown: root.writing

          Column {
            width: parent.width
            spacing: Style.spacing.md
            topPadding: Style.spacing.sm
            bottomPadding: Style.spacing.sm

            // The next seven days, one click each.
            Item {
              id: week
              readonly property var days: Model.nextDays(new Date(root.today + "T12:00:00"))
              readonly property real cell: width / 7
              readonly property int chosen: days.indexOf(root.day)
              width: parent.width
              height: Style.space(48)

              Rectangle {
                id: marker
                property int at: 0
                x: at * week.cell
                width: week.cell
                height: parent.height
                radius: Style.cornerRadius
                color: Style.selectedFillFor(root.foreground, Commons.Color.accent)
                opacity: week.chosen < 0 ? 0 : 1
                // Slides between days; the first choice appears in its place.
                Behavior on x { enabled: marker.opacity > 0; Move {} }
                Behavior on opacity { Move {} }
                Connections {
                  target: week
                  function onChosenChanged() { if (week.chosen >= 0) marker.at = week.chosen }
                }
              }

              Repeater {
                model: week.days
                Rectangle {
                  id: dayCell
                  required property string modelData
                  required property int index
                  readonly property bool chosen: week.chosen === index
                  x: index * week.cell
                  width: week.cell
                  height: week.height
                  radius: Style.cornerRadius
                  color: !chosen && (dayMouse.containsMouse || activeFocus) ? Style.hoverFillFor(root.foreground, Commons.Color.accent) : "transparent"
                  border.width: activeFocus ? 1 : 0
                  border.color: root.dim
                  activeFocusOnTab: true
                  Accessible.role: Accessible.Button
                  Accessible.name: root.dayText(modelData)
                  Keys.onSpacePressed: root.pickDay(modelData)
                  Keys.onReturnPressed: root.submit()
                  Behavior on color { ColorAnimation { duration: Style.duration(120) } }

                  Column {
                    anchors.centerIn: parent
                    spacing: Style.spacing.xxs
                    Label {
                      anchors.horizontalCenter: parent.horizontalCenter
                      text: dayCell.index === 0 ? root.w.today
                        : dayCell.index === 1 ? root.w.tomorrow
                        : new Date(dayCell.modelData + "T12:00:00").toLocaleDateString(root.formatLocale, "ddd")
                      color: dayCell.chosen ? root.foreground : root.dim
                      font.pixelSize: Style.font.caption
                    }
                    Label {
                      anchors.horizontalCenter: parent.horizontalCenter
                      text: String(Number(dayCell.modelData.slice(8)))
                      font.pixelSize: Style.font.title
                      font.bold: dayCell.chosen
                    }
                  }
                  Rectangle {
                    visible: root.busy[dayCell.modelData] === true
                    anchors.horizontalCenter: parent.horizontalCenter
                    anchors.bottom: parent.bottom
                    anchors.bottomMargin: Style.spacing.xxs
                    width: Style.space(3)
                    height: width
                    radius: width / 2
                    color: root.dim
                  }
                  MouseArea {
                    id: dayMouse
                    anchors.fill: parent
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onClicked: root.pickDay(dayCell.modelData)
                  }
                }
              }
            }

            RowLayout {
              width: parent.width
              spacing: Style.spacing.xs
              Chip {
                readonly property bool far: root.day !== "" && week.chosen < 0
                iconText: "󰃭"
                text: far ? root.dayText(root.day) : root.w.otherDay
                selected: far || root.calendarOpen
                onClicked: root.toggleCalendar()
              }
              Chip {
                iconText: "󰂚"
                text: root.w.reminder
                selected: root.kind === "reminder"
                onClicked: root.pickKind(root.kind === "reminder" ? "task" : "reminder")
              }
              Item { Layout.fillWidth: true }
              Label { text: "󰥔"; color: root.dim; font.pixelSize: Style.font.icon }
              TextField {
                id: timeField
                Layout.preferredWidth: Style.space(58)
                horizontalPadding: Style.spacing.sm
                verticalPadding: Style.spacing.sm
                foreground: root.foreground
                font.family: root.fontFamily
                maximumLength: 5
                placeholderText: root.w.time
                background: Rectangle {
                  radius: Style.cornerRadius
                  color: timeField.activeFocus || timeField.hovered ? Style.hoverFillFor(root.foreground, Commons.Color.accent) : "transparent"
                }
                onTextEdited: root.edited()
                onAccepted: root.submit()
              }
            }
          }
        }

        // ---- a day further away
        Reveal {
          id: month
          shown: root.calendarOpen && root.writing

          Column {
            width: parent.width
            spacing: Style.spacing.xs
            bottomPadding: Style.spacing.md

            RowLayout {
              width: parent.width
              Chip { iconText: "󰅁"; onClicked: root.moveMonth(-1) }
              Label {
                Layout.fillWidth: true
                horizontalAlignment: Text.AlignHCenter
                text: new Date(root.calendarYear, root.calendarMonth, 1).toLocaleDateString(root.formatLocale, "MMMM yyyy")
              }
              Chip { iconText: "󰅂"; onClicked: root.moveMonth(1) }
            }

            Grid {
              id: monthGrid
              width: parent.width
              columns: 7
              Repeater {
                model: 7
                Label {
                  required property int index
                  width: monthGrid.width / 7
                  horizontalAlignment: Text.AlignHCenter
                  text: root.formatLocale.dayName((index + 1) % 7, Locale.ShortFormat)
                  color: root.dim
                  font.pixelSize: Style.font.caption
                }
              }
              Repeater {
                model: Model.monthDays(root.calendarYear, root.calendarMonth)
                Chip {
                  required property var modelData
                  width: monthGrid.width / 7
                  horizontalPadding: 0
                  text: modelData.label
                  enabled: modelData.day >= Model.dayOf(root.now)
                  selected: modelData.day === root.day
                  foreground: modelData.inMonth ? root.foreground : root.dim
                  opacity: enabled ? 1 : 0.35
                  onClicked: root.pickDay(modelData.day)
                }
              }
            }
          }
        }

        Reveal {
          id: problem
          shown: root.error !== ""
          Label {
            width: parent.width
            topPadding: Style.spacing.sm
            bottomPadding: Style.spacing.sm
            wrapMode: Text.Wrap
            text: root.error
            color: root.urgent
          }
        }

        // ---- what there is to do
        Column {
          id: list
          readonly property var rows: root.openTasks.slice(0, root.maxRows)
          readonly property real target: topPadding + (footer.visible ? footer.height : 0)
            + rows.filter(function(t) { return !root.leaving[t.id] }).length * root.rowHeight
          width: parent.width
          topPadding: Style.spacing.md

          Repeater {
            model: list.rows
            Item {
              id: row
              required property var modelData
              readonly property bool overdue: Model.isOverdue(modelData, root.now)
              readonly property bool ticked: root.ticked[modelData.id] === true
              property bool arrived: root.fresh[modelData.id] !== true
              readonly property bool there: arrived && root.leaving[modelData.id] !== true
              width: list.width
              height: there ? root.rowHeight : 0
              opacity: there ? 1 : 0
              clip: true
              Behavior on height { Move {} }
              Behavior on opacity { Move {} }
              Component.onCompleted: arrived = true

              Rectangle {
                anchors.fill: parent
                radius: Style.cornerRadius
                color: row.activeFocus ? Style.hoverFillFor(root.foreground, Commons.Color.accent) : "transparent"
                Behavior on color { ColorAnimation { duration: Style.duration(120) } }
              }
              activeFocusOnTab: true
              Accessible.role: Accessible.CheckBox
              Accessible.name: modelData.text
              Keys.onSpacePressed: root.setDone(modelData)
              Keys.onReturnPressed: root.setDone(modelData)

              RowLayout {
                width: parent.width
                height: root.rowHeight
                spacing: Style.spacing.lg
                Label {
                  id: check
                  text: row.ticked ? "󰗠" : rowMouse.containsMouse ? "󰗡" : "󰄰"
                  color: row.ticked || rowMouse.containsMouse ? root.foreground : root.dim
                  font.pixelSize: Style.font.iconLarge
                  scale: row.ticked ? 1.15 : 1
                  Behavior on scale { NumberAnimation { duration: Style.duration(200); easing.type: Easing.OutBack } }
                }
                Label {
                  Layout.fillWidth: true
                  text: row.modelData.text.replace(/\s+/g, " ")
                  elide: Text.ElideRight
                  color: row.ticked ? root.dim : root.foreground
                  font.strikeout: row.ticked
                }
                Label {
                  Layout.rightMargin: Style.spacing.sm
                  text: (row.modelData.kind === "reminder" ? "󰂚 " : "") + root.whenText(row.modelData)
                  color: row.overdue ? root.urgent : root.dim
                  font.pixelSize: Style.font.caption
                }
              }
              // Only the circle ticks: a stray click on the text closes nothing.
              MouseArea {
                id: rowMouse
                width: root.rowHeight
                height: parent.height
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: root.setDone(row.modelData)
              }
            }
          }

          Label {
            id: footer
            readonly property int hidden: root.openTasks.length - root.maxRows
            visible: root.openTasks.length === 0 || hidden > 0
            height: root.rowHeight
            verticalAlignment: Text.AlignVCenter
            text: hidden > 0 ? root.w.more.replace("%1", String(hidden)) : root.w.empty
            color: root.dim
          }
        }
      }
    }
  }
}
