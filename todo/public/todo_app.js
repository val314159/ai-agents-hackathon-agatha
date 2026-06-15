const state = {
  tasks: [],
  filter: "all",
  priority: "all",
  sort: "due",
  query: "",
  view: "tasks",
  selectedTaskId: null,
  uuid: null,
  renderQueued: false,
  pubsub: {
    config: null,
    socket: null,
    reconnectTimer: null,
    reconnectDelay: 1000,
    manuallyClosed: false,
    connectedOnce: false,
  },
};

const elts = {
  form: document.getElementById("taskForm"),
  editor: document.getElementById("taskEditor"),
  editingId: document.getElementById("editingId"),
  title: document.getElementById("titleInput"),
  priority: document.getElementById("priorityInput"),
  due: document.getElementById("dueInput"),
  dueTime: document.getElementById("dueTimeInput"),
  duration: document.getElementById("durationInput"),
  dependencySearch: document.getElementById("dependencySearchInput"),
  dependencyList: document.getElementById("dependencyList"),
  notes: document.getElementById("notesInput"),
  submit: document.getElementById("submitButton"),
  cancelEdit: document.getElementById("cancelEditButton"),
  reload: document.getElementById("reloadButton"),
  error: document.getElementById("errorBox"),
  search: document.getElementById("searchInput"),
  priorityFilter: document.getElementById("priorityFilter"),
  sort: document.getElementById("sortSelect"),
  clearCompleted: document.getElementById("clearCompletedButton"),
  tasksView: document.getElementById("tasksView"),
  summaryView: document.getElementById("summaryView"),
  graphView: document.getElementById("graphView"),
  viewMetric: document.getElementById("viewMetric"),
  summaryOverdue: document.getElementById("summaryOverdue"),
  summaryToday: document.getElementById("summaryToday"),
  summaryUpcoming: document.getElementById("summaryUpcoming"),
  summaryNoDate: document.getElementById("summaryNoDate"),
  summaryDone: document.getElementById("summaryDone"),
  summaryDoneBand: document.getElementById("summaryDoneBand"),
  summaryDetail: document.getElementById("summaryDetail"),
  graphCanvas: document.getElementById("graphCanvas"),
  graphEdgeOverlay: document.getElementById("graphEdgeOverlayInput"),
  graphDetail: document.getElementById("graphDetail"),
  graphStatus: document.getElementById("graphStatus"),
  graphNewTask: document.getElementById("graphNewTaskButton"),
  graphConnect: document.getElementById("graphConnectButton"),
  graphFit: document.getElementById("graphFitButton"),
  graphLayout: document.getElementById("graphLayoutButton"),
  graphHideDone: document.getElementById("graphHideDoneInput"),
  graphNodeOverlay: document.getElementById("graphNodeOverlayInput"),
  graphConnectHandles: document.getElementById("graphConnectHandles"),
  graphConnectWire: document.getElementById("graphConnectWire"),
  list: document.getElementById("taskList"),
  empty: document.getElementById("emptyState"),
  noMatch: document.getElementById("noMatchState"),
  summary: document.getElementById("summaryLine"),
  allCount: document.getElementById("allCount"),
  activeCount: document.getElementById("activeCount"),
  doneCount: document.getElementById("doneCount"),
};

const formState = {
  dependencyIds: new Set(),
  dependencyQuery: "",
};

const graphState = {
  cy: null,
  direction: "LR",
  hideDone: false,
  hasRendered: false,
  connectMode: false,
  connectSourceId: null,
  connectDrag: null,
  selected: null,
  editingNode: false,
  focusNodeOverlay: false,
  editingEdge: false,
  focusEdgeOverlay: false,
};

const priorityRank = { high: 0, medium: 1, low: 2 };
const priorityClass = {
  high: "border-red-200 bg-red-50 text-red-700",
  medium: "border-amber-200 bg-amber-50 text-amber-800",
  low: "border-emerald-200 bg-emerald-50 text-emerald-700",
};
const stateCycle = ["IDLE", "AWAITING", "RUNNING", "READY", "ERROR"];
const stateClass = {
  IDLE: "border-zinc-200 bg-white text-zinc-500",
  AWAITING: "border-sky-200 bg-sky-50 text-sky-700",
  RUNNING: "border-emerald-200 bg-emerald-50 text-emerald-700",
  READY: "border-teal-200 bg-teal-50 text-teal-700",
  ERROR: "border-red-200 bg-red-50 text-red-700",
  DONE: "border-zinc-300 bg-zinc-100 text-zinc-500",
};

const graphNodeColors = {
  IDLE: { background: "#ffffff", border: "#18181b" },
  AWAITING: { background: "#f0f9ff", border: "#18181b" },
  READY: { background: "#ecfdf5", border: "#18181b" },
  RUNNING: { background: "#dcfce7", border: "#18181b" },
  ERROR: { background: "#fef2f2", border: "#18181b" },
  DONE: { background: "#f4f4f5", border: "#18181b" },
};

function normalizeMtdTask(task) {
  if (!task || typeof task !== "object" || !task.id) return null;
  return {
    ...task,
    depends_on: Array.isArray(task.depends_on) ? task.depends_on : [],
    dependants: Array.isArray(task.dependants) ? task.dependants : [],
  };
}

function taskTitle(task) {
  return task?.title || task?.id || "";
}

function taskNotes(task) {
  return task?.notes || "";
}

function taskState(task) {
  return task?.state || "IDLE";
}

function taskPriority(task) {
  return priorityRank[task?.priority] === undefined ? "medium" : task.priority;
}

function taskCompleted(task) {
  return taskState(task) === "DONE";
}

function taskDueAt(task) {
  return task?.deadline || null;
}

function taskDueHasTime(task) {
  return Boolean(task?.due_has_time);
}

function taskDependencies(task) {
  return Array.isArray(task?.depends_on) ? task.depends_on : [];
}

function taskDeleted(task) {
  return Boolean(task?.deleted);
}

function showError(message) {
  elts.error.textContent = message;
  elts.error.hidden = false;
}

function clearError() {
  elts.error.hidden = true;
  elts.error.textContent = "";
}

async function api(path, options = {}) {
  const response = await fetch(path.startsWith("/") ? path.slice(1) : path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const text = await response.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (error) {
      data = { error: text.trim() };
    }
  }
  if (!response.ok) {
    throw new Error(data.error || `Request failed with ${response.status}`);
  }
  return data;
}

async function loadTasks() {
  clearError();
  try {
    const data = await api("api/tasks");
    if (data.uuid) state.uuid = data.uuid;
    replaceTaskList(data.tasks || []);
    renderDependencyChecklist();
    render();
  } catch (error) {
    showError(error.message);
  }
}

function replaceTaskList(tasks) {
  state.tasks = tasks
    .map(normalizeMtdTask)
    .filter((task) => task && !taskDeleted(task));
}

function upsertTask(task) {
  const normalized = normalizeMtdTask(task);
  if (!normalized) return null;
  if (taskDeleted(normalized)) {
    removeTask(normalized.id);
    return normalized;
  }
  const index = state.tasks.findIndex((item) => item.id === normalized.id);
  if (index === -1) state.tasks.push(normalized);
  else state.tasks[index] = normalized;
  return normalized;
}

function removeTask(taskId) {
  state.tasks = state.tasks.filter((task) => task.id !== taskId);
  if (state.selectedTaskId === taskId) state.selectedTaskId = null;
  if (graphState.selected?.type === "node" && graphState.selected.id === taskId) {
    graphState.selected = null;
  }
  if (
    graphState.selected?.type === "edge"
    && (graphState.selected.source === taskId || graphState.selected.target === taskId)
  ) {
    graphState.selected = null;
  }
}

function applyTaskPayload(data) {
  if (data?.uuid) state.uuid = data.uuid;
  if (data?.task) upsertTask(data.task);
}

function scheduleRender() {
  if (state.renderQueued) return;
  state.renderQueued = true;
  requestAnimationFrame(() => {
    state.renderQueued = false;
    renderDependencyChecklist();
    render();
  });
}

function applyRemoteTask(rawTask) {
  const task = normalizeMtdTask(rawTask);
  if (!task) return;
  const taskId = task.id;
  const editingForm = elts.editingId.value === taskId;
  const editingGraphNode = graphState.editingNode
    && graphState.selected?.type === "node"
    && graphState.selected.id === taskId;
  const editingGraphEdge = graphState.editingEdge
    && graphState.selected?.type === "edge"
    && (graphState.selected.source === taskId || graphState.selected.target === taskId);

  upsertTask(task);

  if (editingForm) {
    if (taskDeleted(task)) {
      resetForm();
      showError("Task deleted elsewhere.");
    } else {
      editTask(taskById(taskId) || task);
      showError("Task updated elsewhere. Showing latest version.");
    }
  }

  if (editingGraphNode) {
    cancelGraphNodeEdit();
    showError(taskDeleted(task) ? "Task deleted elsewhere." : "Task updated elsewhere. Showing latest version.");
  }

  if (editingGraphEdge) {
    cancelGraphEdgeEdit();
    showError("Task relation updated elsewhere. Showing latest version.");
  }

  scheduleRender();
}

function pubsubSocketUrl(config) {
  const rawUrl = config.url || "/ws";
  const url = new URL(rawUrl, window.location.href);
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  if (config.channel && !url.searchParams.has("c")) {
    url.searchParams.append("c", config.channel);
  }
  return url.toString();
}

function handlePubsubMessage(raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch (error) {
    console.warn("Ignoring non-JSON pub/sub message", raw);
    return;
  }

  const { method, params = {} } = msg;
  if (method === "initialize") return;
  if (method !== "pub") return;
  if (params.content !== "mtd.event") return;
  if (state.pubsub.config?.channel && params.channel !== state.pubsub.config.channel) return;
  if (state.uuid && params.uuid && params.uuid !== state.uuid) return;
  if (!params.task) return;
  applyRemoteTask(params.task);
}

function schedulePubsubReconnect() {
  const pubsub = state.pubsub;
  if (pubsub.manuallyClosed || pubsub.reconnectTimer || !pubsub.config?.enabled) return;
  pubsub.reconnectTimer = setTimeout(() => {
    pubsub.reconnectTimer = null;
    connectPubsub(pubsub.config);
  }, pubsub.reconnectDelay);
  pubsub.reconnectDelay = Math.min(pubsub.reconnectDelay * 2, 15000);
}

function connectPubsub(config) {
  if (!config?.enabled || !window.WebSocket) return;
  state.pubsub.config = config;
  state.pubsub.manuallyClosed = false;

  if (state.pubsub.socket && state.pubsub.socket.readyState < 2) {
    state.pubsub.manuallyClosed = true;
    state.pubsub.socket.close();
    state.pubsub.manuallyClosed = false;
  }

  const socket = new WebSocket(pubsubSocketUrl(config));
  state.pubsub.socket = socket;

  socket.addEventListener("open", () => {
    state.pubsub.reconnectDelay = 1000;
    if (state.pubsub.connectedOnce) loadTasks();
    state.pubsub.connectedOnce = true;
  });

  socket.addEventListener("message", (event) => {
    handlePubsubMessage(event.data);
  });

  socket.addEventListener("close", (event) => {
    if (state.pubsub.socket !== socket) return;
    state.pubsub.socket = null;
    if (event.code === 1008 || event.reason === "auth_failed") {
      console.warn("Pub/sub authentication failed.");
      return;
    }
    schedulePubsubReconnect();
  });

  socket.addEventListener("error", () => {
    if (socket.readyState < 2) socket.close();
  });
}

async function initPubsub() {
  try {
    const config = await api("api/pubsub-config");
    if (config.uuid) state.uuid = config.uuid;
    state.pubsub.config = config;
    if (config.enabled) connectPubsub(config);
  } catch (error) {
    console.warn("Pub/sub disabled:", error);
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function dateForInput(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return dateToInput(date);
}

function dateToInput(date) {
  const pad = (num) => String(num).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function timeForInput(value, hasTime) {
  if (!value || !hasTime) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (num) => String(num).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function dueLabel(value) {
  if (!value) return "No due date";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
  });
}

function dueLabelForTask(task) {
  const dueAt = taskDueAt(task);
  if (!dueAt) return "No due date";
  const date = new Date(dueAt);
  if (Number.isNaN(date.getTime())) return dueAt;
  if (!taskDueHasTime(task)) return dueLabel(dueAt);
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function dueClass(task) {
  const dueAt = taskDueAt(task);
  if (taskCompleted(task) || !dueAt) return "text-zinc-500";
  const time = new Date(dueAt).getTime();
  if (Number.isNaN(time)) return "text-zinc-500";
  return time < Date.now() ? "text-red-700" : "text-zinc-500";
}

function durationLabel(minutes) {
  const total = Number(minutes);
  if (!Number.isFinite(total) || total <= 0) return "";
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (!hours) return `${mins}m`;
  if (!mins) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

function titleClass(task) {
  const stateValue = taskState(task);
  if (stateValue === "DONE") return "font-normal text-zinc-500 line-through";
  if (stateValue === "RUNNING" || stateValue === "ERROR") return "font-bold text-zinc-950";
  if (stateValue === "AWAITING" || stateValue === "READY") return "font-normal text-zinc-700";
  return "font-normal text-zinc-950";
}

function nextState(value) {
  const index = stateCycle.indexOf(value);
  if (index === -1) return "IDLE";
  return stateCycle[(index + 1) % stateCycle.length];
}

function matchesTask(task) {
  if (state.filter === "active" && taskCompleted(task)) return false;
  if (state.filter === "completed" && !taskCompleted(task)) return false;
  if (state.priority !== "all" && taskPriority(task) !== state.priority) return false;
  const query = state.query.trim().toLowerCase();
  if (!query) return true;
  const dependencies = taskDependencies(task)
    .map((dependency) => {
      const related = taskById(dependency.id);
      return related ? `${taskTitle(related)} ${taskState(related)}` : dependency.id;
    })
    .join(" ");
  return `${taskTitle(task)} ${taskNotes(task)} ${durationLabel(task.duration_minutes)} ${dependencies}`.toLowerCase().includes(query);
}

function sortTasks(tasks) {
  return [...tasks].sort((a, b) => {
    if (state.sort === "priority") {
      return (priorityRank[taskPriority(a)] ?? 9) - (priorityRank[taskPriority(b)] ?? 9)
        || String(taskTitle(a)).localeCompare(String(taskTitle(b)));
    }
    if (state.sort === "created") {
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    }
    if (state.sort === "title") {
      return String(taskTitle(a)).localeCompare(String(taskTitle(b)));
    }
    return String(taskDueAt(a) || "9999").localeCompare(String(taskDueAt(b) || "9999"))
      || (priorityRank[taskPriority(a)] ?? 9) - (priorityRank[taskPriority(b)] ?? 9);
  });
}

function renderCounts() {
  const done = state.tasks.filter(taskCompleted).length;
  const active = state.tasks.length - done;
  elts.allCount.textContent = state.tasks.length;
  elts.activeCount.textContent = active;
  elts.doneCount.textContent = done;
  elts.clearCompleted.disabled = done === 0;
  elts.clearCompleted.classList.toggle("opacity-50", done === 0);
  elts.clearCompleted.classList.toggle("cursor-not-allowed", done === 0);
}

function renderTabs() {
  document.querySelectorAll(".filter-tab").forEach((button) => {
    const selected = button.dataset.filter === state.filter;
    button.className = `filter-tab h-9 flex-1 rounded-md px-3 text-sm font-medium sm:flex-none ${selected ? "bg-zinc-950 text-white" : "text-zinc-600 hover:bg-zinc-100"}`;
  });
  document.querySelectorAll(".view-tab").forEach((button) => {
    const selected = button.dataset.view === state.view;
    button.className = `view-tab inline-flex h-9 items-center gap-2 rounded px-3 text-sm font-semibold ${selected ? "bg-zinc-950 text-white shadow-sm" : "text-zinc-600 hover:bg-white"}`;
  });
}

function taskRow(task) {
  const checked = taskCompleted(task) ? "checked" : "";
  const priority = escapeHtml(taskPriority(task));
  const duration = durationLabel(task.duration_minutes);
  const durationChip = duration ? `<span class="text-zinc-500">${escapeHtml(duration)}</span>` : "";
  const notes = taskNotes(task) ? `<p class="mt-2 whitespace-pre-wrap break-words text-sm text-zinc-600">${escapeHtml(taskNotes(task))}</p>` : "";
  const dependencies = taskDependencies(task);
  const dependencyLine = dependencies.length ? `
    <p class="mt-2 text-xs text-zinc-500">
      blocked by ${dependencies.map((dependency) => {
        const related = taskById(dependency.id);
        const label = related
          ? `${taskTitle(related)} (${taskState(related)})`
          : `${dependency.id} (UNKNOWN)`;
        return `<span class="mr-2 whitespace-nowrap">${escapeHtml(label)}</span>`;
      }).join("")}
    </p>
  ` : "";
  return `
    <li class="rounded-lg border border-zinc-200 bg-white p-4 shadow-sm" data-id="${escapeHtml(task.id)}">
      <div class="flex gap-3">
        <input type="checkbox" title="Mark done" class="task-toggle mt-1 h-5 w-5 rounded border-zinc-300 text-zinc-950 focus:ring-zinc-900" ${checked}>
        <div class="min-w-0 flex-1">
          <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div class="min-w-0">
              <h3 class="break-words text-base ${titleClass(task)}">${escapeHtml(taskTitle(task))}</h3>
              <div class="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <button type="button" title="Cycle task state" class="task-state inline-flex h-6 items-center rounded-md border px-2 font-semibold ${stateClass[taskState(task)] || stateClass.IDLE}">
                  ${escapeHtml(taskState(task))}
                </button>
                <span class="inline-flex h-6 items-center rounded-md border px-2 font-semibold ${priorityClass[taskPriority(task)] || priorityClass.medium}">${priority}</span>
                <span class="${dueClass(task)}">${escapeHtml(dueLabelForTask(task))}</span>
                ${durationChip}
              </div>
              ${notes}
              ${dependencyLine}
            </div>
            <div class="flex shrink-0 gap-1">
              <button type="button" title="Edit task" class="task-edit grid h-9 w-9 place-items-center rounded-lg border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50 focus:outline-none focus:ring-2 focus:ring-zinc-900">
                <i data-lucide="pencil" class="h-4 w-4"></i>
              </button>
              <button type="button" title="Delete task" class="task-delete grid h-9 w-9 place-items-center rounded-lg border border-zinc-300 bg-white text-zinc-700 hover:bg-red-50 hover:text-red-700 focus:outline-none focus:ring-2 focus:ring-red-700">
                <i data-lucide="trash-2" class="h-4 w-4"></i>
              </button>
            </div>
          </div>
        </div>
      </div>
    </li>
  `;
}

function render() {
  renderCounts();
  renderTabs();
  const visible = sortTasks(state.tasks.filter(matchesTask));
  elts.list.innerHTML = visible.map(taskRow).join("");
  const hasAnyTasks = state.tasks.length > 0;
  const hasVisibleTasks = visible.length > 0;
  setPanelVisible(elts.empty, !hasAnyTasks);
  setPanelVisible(elts.noMatch, hasAnyTasks && !hasVisibleTasks);
  const active = state.tasks.filter((task) => !taskCompleted(task)).length;
  elts.summary.textContent = `${visible.length} shown, ${active} active`;
  elts.viewMetric.textContent = state.view === "tasks"
    ? `${visible.length} shown`
    : `${active} active, ${state.tasks.length} total`;
  elts.tasksView.classList.toggle("hidden", state.view !== "tasks");
  elts.summaryView.classList.toggle("hidden", state.view !== "summary");
  elts.graphView.classList.toggle("hidden", state.view !== "graph");
  elts.editor.classList.toggle("hidden", state.view !== "tasks");
  renderSummary(visible);
  renderGraph(visible);
  if (window.lucide) lucide.createIcons();
}

function renderSummary(tasks) {
  const groups = {
    overdue: [],
    today: [],
    upcoming: [],
    noDate: [],
    done: [],
  };
  const now = new Date();
  const todayKey = dateToInput(now);

  for (const task of sortTasks(tasks)) {
    const dueAt = taskDueAt(task);
    if (taskCompleted(task)) {
      groups.done.push(task);
      continue;
    }
    if (!dueAt) {
      groups.noDate.push(task);
      continue;
    }
    const due = new Date(dueAt);
    if (Number.isNaN(due.getTime())) {
      groups.noDate.push(task);
      continue;
    }
    const dueKey = dateToInput(due);
    if (due.getTime() < now.getTime() && dueKey !== todayKey) groups.overdue.push(task);
    else if (dueKey === todayKey) groups.today.push(task);
    else groups.upcoming.push(task);
  }

  renderSummaryGroup(elts.summaryOverdue, groups.overdue, "Nothing overdue.");
  renderSummaryGroup(elts.summaryToday, groups.today, "Nothing due today.");
  renderSummaryGroup(elts.summaryUpcoming, groups.upcoming.slice(0, 12), "No upcoming dated tasks.");
  renderSummaryGroup(elts.summaryNoDate, groups.noDate, "No undated tasks.");
  renderSummaryGroup(elts.summaryDone, groups.done.slice(0, 12), "No completed tasks.");
  elts.summaryDoneBand.hidden = groups.done.length === 0;
  const visibleIds = new Set(tasks.map((task) => task.id));
  if (state.selectedTaskId && !visibleIds.has(state.selectedTaskId)) {
    state.selectedTaskId = null;
  }
  renderSummaryDetail();
}

function renderSummaryGroup(list, tasks, emptyText) {
  if (!tasks.length) {
    list.innerHTML = `<li class="rounded-md border border-dashed border-zinc-200 bg-white/70 px-3 py-2 text-sm text-zinc-500">${emptyText}</li>`;
    return;
  }
  list.innerHTML = tasks.map(summaryRow).join("");
}

function summaryRow(task) {
  const dependencies = taskDependencies(task);
  const blockers = dependencies.filter((dependency) => {
    const related = taskById(dependency.id);
    return related && !taskCompleted(related);
  }).length;
  const readinessChip = blockers
    ? `<span class="rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">Blocked ${blockers}</span>`
    : dependencies.length && !taskCompleted(task)
      ? `<span class="rounded bg-emerald-100 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700">Ready</span>`
    : "";
  const duration = durationLabel(task.duration_minutes);
  const durationChip = duration ? `<span class="text-zinc-500">${escapeHtml(duration)}</span>` : "";
  const selected = task.id === state.selectedTaskId;
  return `
    <li class="summary-row group rounded-md border px-3 py-2 shadow-sm transition hover:-translate-y-0.5 hover:border-zinc-300 hover:shadow-md ${selected ? "border-zinc-950 bg-zinc-950 text-white" : "border-zinc-200 bg-white/90"}" data-id="${escapeHtml(task.id)}">
      <label class="flex cursor-pointer items-start gap-2">
        <input type="checkbox" title="Mark done" class="summary-toggle mt-0.5 h-4 w-4 rounded border-zinc-300 text-zinc-950 focus:ring-zinc-900" ${taskCompleted(task) ? "checked" : ""}>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-sm font-semibold ${selected ? "text-white" : taskCompleted(task) ? "text-zinc-500 line-through" : "text-zinc-950"}">${escapeHtml(taskTitle(task))}</span>
          <span class="mt-1 flex flex-wrap items-center gap-2 text-xs">
            <span class="${selected ? "text-zinc-200" : dueClass(task)}">${escapeHtml(dueLabelForTask(task))}</span>
            ${durationChip}
            ${readinessChip}
          </span>
        </span>
      </label>
    </li>
  `;
}

function renderSummaryDetail() {
  const task = state.selectedTaskId ? taskById(state.selectedTaskId) : null;
  if (!task) {
    elts.summaryDetail.innerHTML = `
      <div class="flex min-h-32 items-center justify-center rounded-md border border-dashed border-zinc-200 bg-zinc-50 px-4 text-center text-sm text-zinc-500">
        Select a summary task to inspect it.
      </div>
    `;
    return;
  }
  const blockers = taskDependencies(task);
  const blockerLine = blockers.length
    ? blockers.map((dependency) => {
        const related = taskById(dependency.id);
        return related
          ? `<span class="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-700">${escapeHtml(taskTitle(related))} (${escapeHtml(taskState(related))})</span>`
          : `<span class="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-700">${escapeHtml(dependency.id)}</span>`;
      }).join("")
    : `<span class="text-sm text-zinc-500">No blockers.</span>`;
  const duration = durationLabel(task.duration_minutes);
  elts.summaryDetail.innerHTML = `
    <div class="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <span class="inline-flex h-6 items-center rounded-md border px-2 text-xs font-semibold ${stateClass[taskState(task)] || stateClass.IDLE}">${escapeHtml(taskState(task))}</span>
          <span class="inline-flex h-6 items-center rounded-md border px-2 text-xs font-semibold ${priorityClass[taskPriority(task)] || priorityClass.medium}">${escapeHtml(taskPriority(task))}</span>
          <span class="text-sm ${dueClass(task)}">${escapeHtml(dueLabelForTask(task))}</span>
          ${duration ? `<span class="text-sm text-zinc-500">${escapeHtml(duration)}</span>` : ""}
        </div>
        <h2 class="mt-2 break-words text-xl font-semibold text-zinc-950">${escapeHtml(taskTitle(task))}</h2>
        ${taskNotes(task) ? `<p class="mt-3 whitespace-pre-wrap text-sm leading-6 text-zinc-700">${escapeHtml(taskNotes(task))}</p>` : `<p class="mt-3 text-sm text-zinc-500">No notes.</p>`}
        <div class="mt-4">
          <h3 class="text-xs font-bold uppercase tracking-wide text-zinc-500">Blocked by</h3>
          <div class="mt-2 flex flex-wrap gap-2">${blockerLine}</div>
        </div>
      </div>
      <div class="flex shrink-0 gap-2">
        <button type="button" class="summary-edit inline-flex h-10 items-center gap-2 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-800 hover:bg-zinc-50">
          <i data-lucide="pencil" class="h-4 w-4"></i>
          <span>Edit</span>
        </button>
        <button type="button" class="summary-complete inline-flex h-10 items-center gap-2 rounded-lg bg-zinc-950 px-3 text-sm font-semibold text-white hover:bg-zinc-800">
          <i data-lucide="${taskCompleted(task) ? "rotate-ccw" : "check"}" class="h-4 w-4"></i>
          <span>${taskCompleted(task) ? "Reopen" : "Done"}</span>
        </button>
      </div>
    </div>
  `;
}

function edgeId(sourceId, kind, targetId) {
  return `${sourceId}::${kind}::${targetId}`;
}

function visibleGraphTasks(tasks) {
  return graphState.hideDone ? tasks.filter((task) => !taskCompleted(task)) : tasks;
}

function graphPosition(task) {
  const position = task.graph_position;
  if (!position) return null;
  const x = Number(position.x);
  const y = Number(position.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

function graphElements(tasks) {
  const visible = visibleGraphTasks(tasks);
  const visibleIds = new Set(visible.map((task) => task.id));
  const nodes = visible.map((task) => {
    const node = {
      data: {
        id: task.id,
        label: taskTitle(task),
        state: taskState(task),
        priority: taskPriority(task),
        due: dueLabelForTask(task),
        duration: durationLabel(task.duration_minutes),
      },
      classes: `state-${String(taskState(task)).toLowerCase()} priority-${taskPriority(task)}`,
    };
    const position = graphPosition(task);
    if (position) node.position = position;
    return node;
  });
  const edges = [];
  for (const task of visible) {
    for (const dependency of taskDependencies(task)) {
      if (!visibleIds.has(dependency.id)) continue;
      const kind = dependency.kind || "allows";
      edges.push({
        data: {
          id: edgeId(dependency.id, kind, task.id),
          source: dependency.id,
          target: task.id,
          kind,
          label: kind,
        },
      });
    }
  }
  return [...nodes, ...edges];
}

function initGraph() {
  if (graphState.cy || !window.cytoscape) return;
  graphState.cy = cytoscape({
    container: elts.graphCanvas,
    wheelSensitivity: 0.18,
    style: [
      {
        selector: "node",
        style: {
          "shape": "round-rectangle",
          "width": 178,
          "height": 64,
          "background-color": "#ffffff",
          "border-width": 2,
          "border-color": "#d4d4d8",
          "label": "data(label)",
          "font-size": 12,
          "font-weight": 700,
          "color": "#18181b",
          "text-wrap": "wrap",
          "text-max-width": 150,
          "text-valign": "center",
          "text-halign": "center",
          "padding": 10,
        },
      },
      { selector: "node.state-idle", style: { "border-color": "#a1a1aa" } },
      { selector: "node.state-awaiting", style: { "border-color": "#38bdf8", "background-color": "#f0f9ff" } },
      { selector: "node.state-ready", style: { "border-color": "#10b981", "background-color": "#ecfdf5" } },
      { selector: "node.state-running", style: { "border-color": "#18181b", "background-color": "#dcfce7" } },
      { selector: "node.state-error", style: { "border-color": "#ef4444", "background-color": "#fef2f2" } },
      { selector: "node.state-done", style: { "border-color": "#d4d4d8", "background-color": "#f4f4f5", "color": "#71717a", "opacity": 0.65 } },
      {
        selector: "edge",
        style: {
          "curve-style": "bezier",
          "width": 2,
          "line-color": "#94a3b8",
          "target-arrow-color": "#94a3b8",
          "target-arrow-shape": "triangle",
          "label": "data(label)",
          "font-size": 10,
          "font-weight": 700,
          "color": "#334155",
          "text-background-color": "#ffffff",
          "text-background-opacity": 0.92,
          "text-background-padding": 3,
          "text-rotation": "autorotate",
        },
      },
      {
        selector: "node:selected",
        style: {
          "border-color": "#18181b",
          "border-width": 4,
          "overlay-opacity": 0.08,
          "overlay-color": "#18181b",
        },
      },
      {
        selector: "node.connect-target",
        style: {
          "border-color": "#0f766e",
          "border-width": 4,
          "overlay-opacity": 0.12,
          "overlay-color": "#0f766e",
        },
      },
      {
        selector: "edge:selected",
        style: {
          "line-color": "#18181b",
          "target-arrow-color": "#18181b",
          "width": 4,
        },
      },
    ],
  });

  graphState.cy.on("tap", "node", (event) => {
    const node = event.target;
    if (graphState.connectMode) {
      handleGraphConnectTap(node.id());
      return;
    }
    cancelGraphNodeEdit();
    cancelGraphEdgeEdit();
    graphState.selected = { type: "node", id: node.id() };
    graphState.editingEdge = false;
    updateGraphOverlays();
    renderGraphDetail();
  });

  graphState.cy.on("dbltap", "node", (event) => {
    startGraphNodeEdit(event.target);
  });

  graphState.cy.on("tap", "edge", (event) => {
    const edge = event.target;
    cancelGraphNodeEdit();
    cancelGraphEdgeEdit();
    graphState.selected = {
      type: "edge",
      source: edge.data("source"),
      target: edge.data("target"),
      kind: edge.data("kind"),
    };
    graphState.editingEdge = false;
    updateGraphOverlays();
    renderGraphDetail();
  });

  graphState.cy.on("dbltap", "edge", (event) => {
    const edge = event.target;
    cancelGraphNodeEdit();
    graphState.selected = {
      type: "edge",
      source: edge.data("source"),
      target: edge.data("target"),
      kind: edge.data("kind"),
    };
    graphState.editingEdge = true;
    graphState.focusEdgeOverlay = true;
    updateGraphOverlays();
    renderGraphDetail();
  });

  graphState.cy.on("tap", (event) => {
    if (event.target !== graphState.cy) return;
    cancelGraphNodeEdit();
    cancelGraphEdgeEdit();
    if (graphState.connectMode) {
      clearGraphConnectMode();
      return;
    }
    graphState.selected = null;
    graphState.editingEdge = false;
    updateGraphOverlays();
    renderGraphDetail();
  });

  graphState.cy.on("dragfree", "node", (event) => {
    saveGraphPosition(event.target.id(), event.target.position());
  });

  graphState.cy.on("pan zoom position render", updateGraphOverlays);
}

function renderGraph(tasks) {
  if (state.view !== "graph") return;
  if (!window.cytoscape) {
    elts.graphDetail.innerHTML = `<p class="text-sm text-red-700">Graph libraries did not load.</p>`;
    return;
  }
  initGraph();
  const visible = visibleGraphTasks(tasks);
  const hasSavedPositions = visible.some((task) => graphPosition(task));
  const hasAllPositions = visible.every((task) => graphPosition(task));
  graphState.cy.elements().remove();
  graphState.cy.add(graphElements(tasks));
  if (!hasSavedPositions) {
    runGraphLayout(false, true);
  } else if (!hasAllPositions) {
    placeMissingGraphNodes(visible);
    saveVisibleGraphPositions();
  } else if (!graphState.hasRendered) {
    graphState.cy.fit(undefined, 28);
  }
  graphState.hasRendered = true;
  restoreGraphSelection();
  renderGraphDetail();
  updateGraphStatus();
  updateGraphOverlays();
}

function runGraphLayout(fit = true, persist = false) {
  if (!graphState.cy) return;
  graphState.cy.layout({
    name: window.dagre ? "dagre" : "breadthfirst",
    rankDir: graphState.direction,
    nodeSep: 42,
    rankSep: 92,
    animate: false,
    fit,
    padding: 28,
  }).run();
  if (persist) setTimeout(saveVisibleGraphPositions, 0);
}

function placeMissingGraphNodes(tasks) {
  if (!graphState.cy) return;
  const positioned = tasks
    .map((task) => graphPosition(task))
    .filter(Boolean);
  const baseX = positioned.length ? Math.max(...positioned.map((position) => position.x)) + 240 : 0;
  const baseY = positioned.length ? Math.min(...positioned.map((position) => position.y)) : 0;
  let index = 0;
  for (const task of tasks) {
    if (graphPosition(task)) continue;
    const node = graphState.cy.getElementById(task.id);
    if (!node.length) continue;
    node.position({ x: baseX, y: baseY + index * 96 });
    index += 1;
  }
}

function setLocalGraphPosition(taskId, position) {
  const task = taskById(taskId);
  if (!task) return;
  task.graph_position = {
    x: Math.round(position.x * 100) / 100,
    y: Math.round(position.y * 100) / 100,
  };
}

async function saveGraphPosition(taskId, position) {
  const graphPosition = {
    x: Math.round(position.x * 100) / 100,
    y: Math.round(position.y * 100) / 100,
  };
  setLocalGraphPosition(taskId, graphPosition);
  try {
    await api(`api/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      body: JSON.stringify({ graph_position: graphPosition }),
    });
  } catch (error) {
    showError(error.message);
  }
}

function saveVisibleGraphPositions() {
  if (!graphState.cy) return;
  graphState.cy.nodes().forEach((node) => {
    saveGraphPosition(node.id(), node.position());
  });
}

function restoreGraphSelection() {
  if (!graphState.cy || !graphState.selected) return;
  graphState.cy.elements().unselect();
  if (graphState.selected.type === "node") {
    const node = graphState.cy.getElementById(graphState.selected.id);
    if (node.length) node.select();
    else graphState.selected = null;
    return;
  }
  const edge = graphState.cy.getElementById(edgeId(
    graphState.selected.source,
    graphState.selected.kind,
    graphState.selected.target,
  ));
  if (edge.length) edge.select();
  else graphState.selected = null;
  updateGraphOverlays();
}

function selectedGraphEdge() {
  if (!graphState.cy || !graphState.selected || graphState.selected.type !== "edge") return null;
  const edge = graphState.cy.getElementById(edgeId(
    graphState.selected.source,
    graphState.selected.kind,
    graphState.selected.target,
  ));
  return edge.length ? edge : null;
}

function selectedGraphNode() {
  if (!graphState.cy || !graphState.selected || graphState.selected.type !== "node") return null;
  const node = graphState.cy.getElementById(graphState.selected.id);
  return node.length ? node : null;
}

function updateGraphOverlays() {
  updateGraphNodeOverlay();
  updateGraphEdgeOverlay();
  updateGraphConnectHandle();
  updateGraphConnectWire();
}

function startGraphNodeEdit(node) {
  const task = taskById(node.id());
  if (!task) return;
  cancelGraphEdgeEdit();
  graphState.selected = { type: "node", id: node.id() };
  graphState.editingNode = true;
  graphState.focusNodeOverlay = true;
  elts.graphNodeOverlay.value = taskTitle(task);
  updateGraphOverlays();
  renderGraphDetail();
}

function cancelGraphNodeEdit() {
  if (!graphState.editingNode) return;
  graphState.editingNode = false;
  graphState.focusNodeOverlay = false;
  elts.graphNodeOverlay.blur();
  elts.graphNodeOverlay.classList.add("hidden");
}

function updateGraphNodeOverlay() {
  if (!elts.graphNodeOverlay) return;
  const node = selectedGraphNode();
  if (!node || state.view !== "graph" || !graphState.editingNode) {
    elts.graphNodeOverlay.classList.add("hidden");
    return;
  }

  const box = node.renderedBoundingBox({ includeLabels: false });
  const task = taskById(node.id());
  const colors = graphNodeColors[taskState(task)] || graphNodeColors.IDLE;
  elts.graphNodeOverlay.style.left = `${box.x1}px`;
  elts.graphNodeOverlay.style.top = `${box.y1}px`;
  elts.graphNodeOverlay.style.width = `${Math.max(132, box.w)}px`;
  elts.graphNodeOverlay.style.height = `${Math.max(48, box.h)}px`;
  elts.graphNodeOverlay.style.backgroundColor = colors.background;
  elts.graphNodeOverlay.style.borderColor = colors.border;
  elts.graphNodeOverlay.classList.remove("hidden");
  if (graphState.focusNodeOverlay) {
    graphState.focusNodeOverlay = false;
    requestAnimationFrame(() => {
      elts.graphNodeOverlay.focus();
      elts.graphNodeOverlay.select();
    });
  }
}

async function saveSelectedGraphNodeTitle(input = null) {
  if (!graphState.selected || graphState.selected.type !== "node") return;
  const titleInput = input || elts.graphNodeOverlay;
  const title = titleInput.value.trim();
  if (!title) {
    showError("Task title is required.");
    return;
  }
  const taskId = graphState.selected.id;
  clearError();
  graphState.editingNode = false;
  graphState.focusNodeOverlay = false;
  elts.graphNodeOverlay.classList.add("hidden");
  try {
    const data = await api(`api/tasks/${encodeURIComponent(taskId)}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    });
    applyTaskPayload(data);
    graphState.selected = { type: "node", id: taskId };
    renderDependencyChecklist();
    render();
  } catch (error) {
    graphState.editingNode = true;
    elts.graphNodeOverlay.classList.remove("hidden");
    showError(error.message);
  }
}

function cancelGraphEdgeEdit() {
  if (!graphState.editingEdge) return;
  graphState.editingEdge = false;
  graphState.focusEdgeOverlay = false;
  if (graphState.selected && graphState.selected.type === "edge") {
    elts.graphEdgeOverlay.value = graphState.selected.kind;
    const detailInput = document.getElementById("graphEdgeKindInput");
    if (detailInput) detailInput.value = graphState.selected.kind;
  }
  elts.graphEdgeOverlay.blur();
  elts.graphEdgeOverlay.classList.add("hidden");
}

function updateGraphEdgeOverlay() {
  if (!elts.graphEdgeOverlay) return;
  const edge = selectedGraphEdge();
  if (!edge || state.view !== "graph" || !graphState.editingEdge) {
    elts.graphEdgeOverlay.classList.add("hidden");
    return;
  }

  const source = edge.source().renderedPosition();
  const target = edge.target().renderedPosition();
  const midX = (source.x + target.x) / 2;
  const midY = (source.y + target.y) / 2;
  let angle = Math.atan2(target.y - source.y, target.x - source.x) * 180 / Math.PI;
  if (angle > 90 || angle < -90) angle += 180;

  elts.graphEdgeOverlay.value = graphState.selected.kind;
  elts.graphEdgeOverlay.style.width = `${Math.max(44, graphState.selected.kind.length * 7 + 12)}px`;
  elts.graphEdgeOverlay.classList.remove("hidden");
  elts.graphEdgeOverlay.style.left = `${midX}px`;
  elts.graphEdgeOverlay.style.top = `${midY}px`;
  elts.graphEdgeOverlay.style.transform = `translate(-50%, -50%) rotate(${angle}deg)`;
  if (graphState.focusEdgeOverlay) {
    graphState.focusEdgeOverlay = false;
    requestAnimationFrame(() => {
      elts.graphEdgeOverlay.focus();
      elts.graphEdgeOverlay.select();
    });
  }
}

function updateGraphConnectHandle() {
  if (!elts.graphConnectHandles) return;
  const node = selectedGraphNode();
  if (!node || state.view !== "graph" || graphState.editingNode || graphState.connectDrag) {
    elts.graphConnectHandles.classList.add("hidden");
    return;
  }
  const box = node.renderedBoundingBox({ includeLabels: false });
  const points = graphHandlePoints(box);
  elts.graphConnectHandles.querySelectorAll(".graph-connect-handle").forEach((handle) => {
    const point = points[handle.dataset.side] || points.right;
    handle.style.left = `${point.x}px`;
    handle.style.top = `${point.y}px`;
    handle.style.transform = "translate(-50%, -50%)";
  });
  elts.graphConnectHandles.classList.remove("hidden");
}

function graphHandlePoints(box) {
  return {
    top: { x: box.x1 + box.w / 2, y: box.y1 },
    right: { x: box.x2, y: box.y1 + box.h / 2 },
    bottom: { x: box.x1 + box.w / 2, y: box.y2 },
    left: { x: box.x1, y: box.y1 + box.h / 2 },
  };
}

function updateGraphConnectWire() {
  if (!elts.graphConnectWire) return;
  const drag = graphState.connectDrag;
  if (!drag || state.view !== "graph") {
    elts.graphConnectWire.classList.add("hidden");
    return;
  }
  const dx = drag.pointer.x - drag.start.x;
  const dy = drag.pointer.y - drag.start.y;
  const length = Math.hypot(dx, dy);
  const angle = Math.atan2(dy, dx) * 180 / Math.PI;
  elts.graphConnectWire.style.left = `${drag.start.x}px`;
  elts.graphConnectWire.style.top = `${drag.start.y}px`;
  elts.graphConnectWire.style.width = `${length}px`;
  elts.graphConnectWire.style.transform = `rotate(${angle}deg)`;
  elts.graphConnectWire.classList.remove("hidden");
}

function graphPointFromClient(clientX, clientY) {
  const rect = elts.graphCanvas.getBoundingClientRect();
  return {
    x: clientX - rect.left,
    y: clientY - rect.top,
  };
}

function graphNodeAtPoint(point, skipId = null) {
  if (!graphState.cy) return null;
  let match = null;
  graphState.cy.nodes().forEach((node) => {
    if (skipId && node.id() === skipId) return;
    const box = node.renderedBoundingBox({ includeLabels: false });
    if (point.x >= box.x1 && point.x <= box.x2 && point.y >= box.y1 && point.y <= box.y2) {
      match = node;
    }
  });
  return match;
}

function clearGraphConnectTarget() {
  if (!graphState.cy) return;
  graphState.cy.nodes(".connect-target").removeClass("connect-target");
}

function updateGraphConnectDrag(clientX, clientY) {
  const drag = graphState.connectDrag;
  if (!drag) return;
  const pointer = graphPointFromClient(clientX, clientY);
  const target = graphNodeAtPoint(pointer, drag.source);
  clearGraphConnectTarget();
  if (target) target.addClass("connect-target");
  drag.pointer = pointer;
  drag.target = target ? target.id() : null;
  updateGraphStatus();
  updateGraphConnectWire();
}

async function createGraphRelation(sourceId, targetId) {
  if (!sourceId || !targetId || sourceId === targetId) return;
  clearError();
  try {
    const data = await api("api/relations", {
      method: "POST",
      body: JSON.stringify({
        source_id: sourceId,
        target_id: targetId,
        kind: "allows",
      }),
    });
    applyTaskListPayload(data);
    graphState.selected = { type: "edge", source: sourceId, target: targetId, kind: "allows" };
    clearGraphConnectMode();
    render();
  } catch (error) {
    showError(error.message);
  }
}

async function deleteSelectedGraphElement() {
  if (state.view !== "graph" || !graphState.selected || graphState.editingNode || graphState.editingEdge) return;
  clearError();
  const selected = graphState.selected;
  try {
    if (selected.type === "edge") {
      const data = await api("api/relations", {
        method: "DELETE",
        body: JSON.stringify({
          source_id: selected.source,
          target_id: selected.target,
          kind: selected.kind,
        }),
      });
      graphState.selected = null;
      applyTaskListPayload(data);
      render();
      return;
    }

    if (selected.type === "node") {
      const data = await api(`api/tasks/${encodeURIComponent(selected.id)}`, { method: "DELETE" });
      applyTaskPayload(data);
      if (elts.editingId.value === selected.id) resetForm();
      graphState.selected = null;
      renderDependencyChecklist();
      render();
    }
  } catch (error) {
    showError(error.message);
  }
}

function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return target.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function updateGraphStatus() {
  if (graphState.connectDrag) {
    elts.graphStatus.classList.remove("hidden");
    elts.graphStatus.textContent = graphState.connectDrag.target
      ? "Release to connect."
      : "Drag onto another task box.";
    elts.graphConnect.classList.remove("bg-zinc-950", "text-white");
    return;
  }
  if (!graphState.connectMode) {
    elts.graphStatus.classList.add("hidden");
    elts.graphStatus.textContent = "";
    elts.graphConnect.classList.remove("bg-zinc-950", "text-white");
    return;
  }
  elts.graphStatus.classList.remove("hidden");
  elts.graphStatus.textContent = graphState.connectSourceId
    ? "Select the task this one allows."
    : "Select the source task.";
  elts.graphConnect.classList.add("bg-zinc-950", "text-white");
}

function clearGraphConnectMode() {
  graphState.connectMode = false;
  graphState.connectSourceId = null;
  graphState.connectDrag = null;
  clearGraphConnectTarget();
  updateGraphOverlays();
  updateGraphStatus();
}

async function handleGraphConnectTap(taskId) {
  if (!graphState.connectSourceId) {
    graphState.connectSourceId = taskId;
    updateGraphStatus();
    return;
  }
  if (graphState.connectSourceId === taskId) {
    showError("A task cannot relate to itself.");
    return;
  }
  try {
    await createGraphRelation(graphState.connectSourceId, taskId);
  } catch (error) {
    showError(error.message);
  }
}

function applyTaskListPayload(data) {
  if (!Array.isArray(data.tasks)) return;
  if (data.uuid) state.uuid = data.uuid;
  replaceTaskList(data.tasks);
  renderDependencyChecklist();
}

function outgoingRelations(taskId) {
  const relations = [];
  for (const task of state.tasks) {
    for (const dependency of taskDependencies(task)) {
      if (dependency.id === taskId) {
        relations.push({ target: task, kind: dependency.kind || "allows" });
      }
    }
  }
  return relations;
}

function renderGraphDetail() {
  if (!graphState.selected) {
    elts.graphDetail.innerHTML = `
      <div class="flex min-h-32 items-center justify-center rounded-md border border-dashed border-zinc-200 bg-zinc-50 px-4 text-center text-sm text-zinc-500">
        Select a task box or arrow to inspect it.
      </div>
    `;
    return;
  }

  if (graphState.selected.type === "node") {
    renderGraphNodeDetail();
    return;
  }

  renderGraphEdgeDetail();
}

function renderGraphNodeDetail() {
  const task = taskById(graphState.selected.id);
  if (!task) {
    graphState.selected = null;
    renderGraphDetail();
    return;
  }
  const incoming = taskDependencies(task);
  const outgoing = outgoingRelations(task.id);
  const incomingHtml = incoming.length
    ? incoming.map((rel) => {
        const related = taskById(rel.id);
        return `<span class="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-700">${escapeHtml(related ? taskTitle(related) : rel.id)} ${escapeHtml(rel.kind || "allows")} this</span>`;
      }).join("")
    : `<span class="text-sm text-zinc-500">No incoming arrows.</span>`;
  const outgoingHtml = outgoing.length
    ? outgoing.map((rel) => `<span class="rounded-md border border-zinc-200 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-700">allows ${escapeHtml(taskTitle(rel.target))}</span>`).join("")
    : `<span class="text-sm text-zinc-500">No outgoing arrows.</span>`;
  elts.graphDetail.innerHTML = `
    <div class="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <span class="inline-flex h-6 items-center rounded-md border px-2 text-xs font-semibold ${stateClass[taskState(task)] || stateClass.IDLE}">${escapeHtml(taskState(task))}</span>
          <span class="inline-flex h-6 items-center rounded-md border px-2 text-xs font-semibold ${priorityClass[taskPriority(task)] || priorityClass.medium}">${escapeHtml(taskPriority(task))}</span>
          <span class="text-sm ${dueClass(task)}">${escapeHtml(dueLabelForTask(task))}</span>
        </div>
        <h2 class="mt-2 break-words text-xl font-semibold text-zinc-950">${escapeHtml(taskTitle(task))}</h2>
        <div class="mt-4 grid gap-3 md:grid-cols-2">
          <div>
            <h3 class="text-xs font-bold uppercase tracking-wide text-zinc-500">Blocked by</h3>
            <div class="mt-2 flex flex-wrap gap-2">${incomingHtml}</div>
          </div>
          <div>
            <h3 class="text-xs font-bold uppercase tracking-wide text-zinc-500">Allows</h3>
            <div class="mt-2 flex flex-wrap gap-2">${outgoingHtml}</div>
          </div>
        </div>
      </div>
      <div class="flex shrink-0 gap-2">
        <button type="button" class="graph-edit-task inline-flex h-10 items-center gap-2 rounded-lg border border-zinc-300 bg-white px-3 text-sm font-semibold text-zinc-800 hover:bg-zinc-50">
          <i data-lucide="pencil" class="h-4 w-4"></i>
          <span>Edit</span>
        </button>
        <button type="button" class="graph-complete-task inline-flex h-10 items-center gap-2 rounded-lg bg-zinc-950 px-3 text-sm font-semibold text-white hover:bg-zinc-800">
          <i data-lucide="${taskCompleted(task) ? "rotate-ccw" : "check"}" class="h-4 w-4"></i>
          <span>${taskCompleted(task) ? "Reopen" : "Done"}</span>
        </button>
      </div>
    </div>
  `;
}

function renderGraphEdgeDetail() {
  const source = taskById(graphState.selected.source);
  const target = taskById(graphState.selected.target);
  if (!source || !target) {
    graphState.selected = null;
    renderGraphDetail();
    return;
  }
  elts.graphDetail.innerHTML = `
    <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2 text-lg font-semibold text-zinc-950">
          <span class="truncate">${escapeHtml(taskTitle(source))}</span>
          <span class="text-zinc-400">-></span>
          <input id="graphEdgeKindInput" value="${escapeHtml(graphState.selected.kind)}" class="h-9 w-36 rounded-md border border-zinc-300 bg-zinc-50 px-2 text-center text-sm font-bold text-zinc-950 outline-none focus:border-zinc-900 focus:ring-2 focus:ring-zinc-200">
          <span class="text-zinc-400">-></span>
          <span class="truncate">${escapeHtml(taskTitle(target))}</span>
        </div>
        <p class="mt-1 text-xs text-zinc-500">Press Enter to save the arrow kind.</p>
      </div>
      <div class="flex shrink-0 gap-2">
        <button type="button" class="graph-delete-edge inline-flex h-10 items-center gap-2 rounded-lg border border-red-300 bg-white px-3 text-sm font-semibold text-red-700 hover:bg-red-50">
          <i data-lucide="trash-2" class="h-4 w-4"></i>
          <span>Delete</span>
        </button>
      </div>
    </div>
  `;
}

async function saveSelectedGraphEdgeKind(input = null) {
  if (!graphState.selected || graphState.selected.type !== "edge") return;
  const kindInput = input || document.getElementById("graphEdgeKindInput") || elts.graphEdgeOverlay;
  if (!kindInput) return;
  clearError();
  try {
    const data = await api("api/relations", {
      method: "PATCH",
      body: JSON.stringify({
        source_id: graphState.selected.source,
        target_id: graphState.selected.target,
        kind: graphState.selected.kind,
        new_kind: kindInput.value,
      }),
    });
    const newKind = kindInput.value.trim().toLowerCase() || "allows";
    graphState.selected = null;
    graphState.editingEdge = false;
    elts.graphEdgeOverlay.value = newKind;
    applyTaskListPayload(data);
    render();
    elts.graphEdgeOverlay.blur();
    elts.graphEdgeOverlay.classList.add("hidden");
  } catch (error) {
    showError(error.message);
  }
}

function taskById(id) {
  return state.tasks.find((task) => task.id === id);
}

function selectedDependencyIds() {
  return [...formState.dependencyIds];
}

function selectedDependencyRelations() {
  const current = taskById(elts.editingId.value);
  const currentKinds = new Map(
    taskDependencies(current).map((dependency) => [dependency.id, dependency.kind || "allows"]),
  );
  return selectedDependencyIds().map((id) => ({
    id,
    kind: currentKinds.get(id) || "allows",
  }));
}

function setSelectedDependencyIds(selectedIds = []) {
  formState.dependencyIds = new Set(selectedIds);
}

function renderDependencyChecklist() {
  const editingId = elts.editingId.value;
  const query = formState.dependencyQuery.trim().toLowerCase();
  const candidates = state.tasks
    .filter((task) => task.id !== editingId)
    .filter((task) => {
      if (!query) return true;
      return `${taskTitle(task)} ${taskState(task)} ${dueLabelForTask(task)}`.toLowerCase().includes(query);
    });

  if (!state.tasks.some((task) => task.id !== editingId)) {
    elts.dependencyList.innerHTML = `<p class="px-3 py-2 text-sm text-zinc-500">No other tasks yet.</p>`;
    return;
  }

  if (!candidates.length) {
    elts.dependencyList.innerHTML = `<p class="px-3 py-2 text-sm text-zinc-500">No matching tasks.</p>`;
    return;
  }

  elts.dependencyList.innerHTML = candidates
    .map((task) => {
      const checked = formState.dependencyIds.has(task.id) ? "checked" : "";
      const due = taskDueAt(task) ? `<span class="text-zinc-500">${escapeHtml(dueLabelForTask(task))}</span>` : "";
      return `
        <label class="flex cursor-pointer items-start gap-2 border-b border-zinc-100 px-3 py-2 last:border-b-0 hover:bg-zinc-50">
          <input type="checkbox" class="dependency-toggle mt-0.5 h-4 w-4 rounded border-zinc-300 text-zinc-950 focus:ring-zinc-900" value="${escapeHtml(task.id)}" ${checked}>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm text-zinc-900">${escapeHtml(taskTitle(task))}</span>
            <span class="mt-0.5 flex flex-wrap gap-2 text-xs text-zinc-500">
              <span>${escapeHtml(taskState(task))}</span>
              ${due}
            </span>
          </span>
        </label>
      `;
    })
    .join("");
}

function setPanelVisible(panel, visible) {
  panel.classList.toggle("hidden", !visible);
  panel.classList.toggle("flex", visible);
}

function formPayload() {
  const hasDueTime = Boolean(elts.due.value && elts.dueTime.value);
  const dueTime = hasDueTime ? `${elts.dueTime.value}:00` : "23:59:59";
  const dueAt = elts.due.value
    ? new Date(`${elts.due.value}T${dueTime}`).toISOString()
    : null;
  const duration = elts.duration.value === "" ? null : Number.parseInt(elts.duration.value, 10);
  return {
    title: elts.title.value.trim(),
    priority: elts.priority.value,
    deadline: dueAt,
    due_has_time: hasDueTime,
    duration_minutes: Number.isFinite(duration) && duration > 0 ? duration : null,
    depends_on: selectedDependencyRelations(),
    notes: elts.notes.value.trim(),
  };
}

function resetForm() {
  elts.form.reset();
  elts.priority.value = "medium";
  elts.editingId.value = "";
  formState.dependencyQuery = "";
  elts.dependencySearch.value = "";
  setSelectedDependencyIds();
  renderDependencyChecklist();
  elts.submit.querySelector("span").textContent = "Add task";
  elts.cancelEdit.hidden = true;
  elts.title.focus();
  if (window.lucide) lucide.createIcons();
}

function editTask(task) {
  elts.editingId.value = task.id;
  elts.title.value = taskTitle(task);
  elts.priority.value = taskPriority(task);
  elts.due.value = dateForInput(taskDueAt(task));
  elts.dueTime.value = timeForInput(taskDueAt(task), taskDueHasTime(task));
  elts.duration.value = task.duration_minutes || "";
  formState.dependencyQuery = "";
  elts.dependencySearch.value = "";
  setSelectedDependencyIds(taskDependencies(task).map((dependency) => dependency.id));
  renderDependencyChecklist();
  elts.notes.value = taskNotes(task);
  elts.submit.querySelector("span").textContent = "Save task";
  elts.cancelEdit.hidden = false;
  elts.title.focus();
  if (window.lucide) lucide.createIcons();
}

elts.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearError();
  const id = elts.editingId.value;
  const payload = formPayload();
  if (!payload.title) {
    showError("Task title is required.");
    return;
  }
  elts.submit.disabled = true;
  try {
    let data;
    if (id) {
      data = await api(`api/tasks/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
    } else {
      data = await api("api/tasks", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    }
    applyTaskPayload(data);
    resetForm();
    render();
  } catch (error) {
    showError(error.message);
  } finally {
    elts.submit.disabled = false;
  }
});

elts.form.addEventListener("click", (event) => {
  const datePreset = event.target.closest(".date-preset");
  if (datePreset) {
    if (datePreset.dataset.dateClear) {
      elts.due.value = "";
      elts.dueTime.value = "";
      return;
    }
    const date = new Date();
    date.setDate(date.getDate() + Number.parseInt(datePreset.dataset.dateDays, 10));
    elts.due.value = dateToInput(date);
    return;
  }

  const timePreset = event.target.closest(".time-preset");
  if (timePreset) {
    elts.dueTime.value = timePreset.dataset.timeClear ? "" : timePreset.dataset.timeValue;
    return;
  }

  const durationPreset = event.target.closest(".duration-preset");
  if (durationPreset) {
    elts.duration.value = durationPreset.dataset.durationClear ? "" : durationPreset.dataset.durationMinutes;
  }
});

elts.dependencySearch.addEventListener("input", () => {
  formState.dependencyQuery = elts.dependencySearch.value;
  renderDependencyChecklist();
});

elts.dependencyList.addEventListener("change", (event) => {
  if (!event.target.classList.contains("dependency-toggle")) return;
  if (event.target.checked) {
    formState.dependencyIds.add(event.target.value);
  } else {
    formState.dependencyIds.delete(event.target.value);
  }
});

elts.list.addEventListener("change", async (event) => {
  if (!event.target.classList.contains("task-toggle")) return;
  const row = event.target.closest("li[data-id]");
  if (!row) return;
  clearError();
  try {
    const data = await api(`api/tasks/${encodeURIComponent(row.dataset.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ state: event.target.checked ? "DONE" : "RUNNING" }),
    });
    applyTaskPayload(data);
    renderDependencyChecklist();
    render();
  } catch (error) {
    event.target.checked = !event.target.checked;
    showError(error.message);
  }
});

elts.list.addEventListener("click", async (event) => {
  const row = event.target.closest("li[data-id]");
  if (!row) return;
  const task = state.tasks.find((item) => item.id === row.dataset.id);
  if (!task) return;

  if (event.target.closest(".task-edit")) {
    editTask(task);
    return;
  }

  if (event.target.closest(".task-state")) {
    clearError();
    try {
      const data = await api(`api/tasks/${encodeURIComponent(task.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ state: nextState(taskState(task)) }),
      });
      applyTaskPayload(data);
      renderDependencyChecklist();
      render();
    } catch (error) {
      showError(error.message);
    }
    return;
  }

  if (event.target.closest(".task-delete")) {
    if (!confirm("Delete this task?")) return;
    clearError();
    try {
      const data = await api(`api/tasks/${encodeURIComponent(task.id)}`, { method: "DELETE" });
      applyTaskPayload(data);
      if (elts.editingId.value === task.id) resetForm();
      renderDependencyChecklist();
      render();
    } catch (error) {
      showError(error.message);
    }
  }
});

document.querySelectorAll(".filter-tab").forEach((button) => {
  button.addEventListener("click", () => {
    state.filter = button.dataset.filter;
    render();
  });
});

document.querySelectorAll(".view-tab").forEach((button) => {
  button.addEventListener("click", () => {
    state.view = button.dataset.view;
    render();
  });
});

elts.graphNewTask.addEventListener("click", async () => {
  const title = prompt("New task");
  if (!title || !title.trim()) return;
  clearError();
  try {
    const data = await api("api/tasks", {
      method: "POST",
      body: JSON.stringify({
        title: title.trim(),
        priority: "medium",
        deadline: null,
        due_has_time: false,
        duration_minutes: null,
        depends_on: [],
        notes: "",
      }),
    });
    applyTaskPayload(data);
    renderDependencyChecklist();
    render();
  } catch (error) {
    showError(error.message);
  }
});

elts.graphConnect.addEventListener("click", () => {
  cancelGraphNodeEdit();
  cancelGraphEdgeEdit();
  graphState.connectMode = !graphState.connectMode;
  graphState.connectSourceId = null;
  updateGraphStatus();
  updateGraphOverlays();
});

elts.graphFit.addEventListener("click", () => {
  if (!graphState.cy) return;
  graphState.cy.fit(undefined, 28);
});

elts.graphLayout.addEventListener("click", () => {
  graphState.direction = graphState.direction === "LR" ? "TB" : "LR";
  elts.graphLayout.querySelector("span").textContent = `Layout ${graphState.direction}`;
  runGraphLayout(true, true);
});

elts.graphHideDone.addEventListener("change", () => {
  graphState.hideDone = elts.graphHideDone.checked;
  render();
});

elts.search.addEventListener("input", () => {
  state.query = elts.search.value;
  render();
});

elts.priorityFilter.addEventListener("change", () => {
  state.priority = elts.priorityFilter.value;
  render();
});

elts.sort.addEventListener("change", () => {
  state.sort = elts.sort.value;
  render();
});

elts.clearCompleted.addEventListener("click", async () => {
  const done = state.tasks.filter(taskCompleted).length;
  if (!done || !confirm(`Delete ${done} completed task${done === 1 ? "" : "s"}?`)) return;
  clearError();
  try {
    const data = await api("api/tasks/clear-completed", { method: "POST", body: "{}" });
    for (const taskId of data.deleted || []) removeTask(taskId);
    resetForm();
    renderDependencyChecklist();
    render();
  } catch (error) {
    showError(error.message);
  }
});

elts.summaryView.addEventListener("change", async (event) => {
  if (!event.target.classList.contains("summary-toggle")) return;
  const row = event.target.closest("li[data-id]");
  if (!row) return;
  clearError();
  try {
    const data = await api(`api/tasks/${encodeURIComponent(row.dataset.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ state: event.target.checked ? "DONE" : "RUNNING" }),
    });
    applyTaskPayload(data);
    renderDependencyChecklist();
    render();
  } catch (error) {
    event.target.checked = !event.target.checked;
    showError(error.message);
  }
});

elts.summaryView.addEventListener("click", async (event) => {
  if (event.target.closest(".summary-toggle")) return;

  if (event.target.closest(".summary-edit")) {
    const task = state.selectedTaskId ? taskById(state.selectedTaskId) : null;
    if (!task) return;
    state.view = "tasks";
    editTask(task);
    render();
    return;
  }

  if (event.target.closest(".summary-complete")) {
    const task = state.selectedTaskId ? taskById(state.selectedTaskId) : null;
    if (!task) return;
    clearError();
    try {
      const data = await api(`api/tasks/${encodeURIComponent(task.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ state: taskCompleted(task) ? "RUNNING" : "DONE" }),
      });
      applyTaskPayload(data);
      renderDependencyChecklist();
      render();
    } catch (error) {
      showError(error.message);
    }
    return;
  }

  const row = event.target.closest(".summary-row[data-id]");
  if (!row) return;
  state.selectedTaskId = row.dataset.id;
  render();
});

elts.graphDetail.addEventListener("click", async (event) => {
  if (!graphState.selected) return;

  if (event.target.closest(".graph-edit-task")) {
    cancelGraphNodeEdit();
    cancelGraphEdgeEdit();
    if (graphState.selected.type !== "node") return;
    const task = taskById(graphState.selected.id);
    if (!task) return;
    state.view = "tasks";
    editTask(task);
    render();
    return;
  }

  if (event.target.closest(".graph-complete-task")) {
    cancelGraphNodeEdit();
    cancelGraphEdgeEdit();
    if (graphState.selected.type !== "node") return;
    const task = taskById(graphState.selected.id);
    if (!task) return;
    clearError();
    try {
      const data = await api(`api/tasks/${encodeURIComponent(task.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ state: taskCompleted(task) ? "RUNNING" : "DONE" }),
      });
      applyTaskPayload(data);
      renderDependencyChecklist();
      render();
    } catch (error) {
      showError(error.message);
    }
    return;
  }

  if (event.target.closest(".graph-delete-edge")) {
    cancelGraphNodeEdit();
    cancelGraphEdgeEdit();
    if (graphState.selected.type !== "edge") return;
    clearError();
    try {
      const data = await api("api/relations", {
        method: "DELETE",
        body: JSON.stringify({
          source_id: graphState.selected.source,
          target_id: graphState.selected.target,
          kind: graphState.selected.kind,
        }),
      });
      graphState.selected = null;
      applyTaskListPayload(data);
      render();
    } catch (error) {
      showError(error.message);
    }
  }
});

elts.graphDetail.addEventListener("keydown", async (event) => {
  if (event.target.id !== "graphEdgeKindInput" || event.key !== "Enter") return;
  event.preventDefault();
  await saveSelectedGraphEdgeKind(event.target);
});

elts.graphDetail.addEventListener("input", (event) => {
  if (event.target.id !== "graphEdgeKindInput") return;
  elts.graphEdgeOverlay.value = event.target.value;
});

elts.graphNodeOverlay.addEventListener("keydown", async (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    await saveSelectedGraphNodeTitle(event.target);
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    cancelGraphNodeEdit();
  }
});

elts.graphNodeOverlay.addEventListener("blur", async () => {
  if (graphState.editingNode) await saveSelectedGraphNodeTitle(elts.graphNodeOverlay);
});

elts.graphEdgeOverlay.addEventListener("keydown", async (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    await saveSelectedGraphEdgeKind(event.target);
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    cancelGraphEdgeEdit();
  }
});

elts.graphEdgeOverlay.addEventListener("blur", () => {
  if (graphState.editingEdge) cancelGraphEdgeEdit();
});

elts.graphEdgeOverlay.addEventListener("input", (event) => {
  event.target.style.width = `${Math.max(44, event.target.value.length * 7 + 12)}px`;
  const detailInput = document.getElementById("graphEdgeKindInput");
  if (detailInput) detailInput.value = event.target.value;
});

elts.graphConnectHandles.addEventListener("pointerdown", (event) => {
  const handle = event.target.closest(".graph-connect-handle");
  if (!handle) return;
  const node = selectedGraphNode();
  if (!node) return;
  event.preventDefault();
  event.stopPropagation();
  const box = node.renderedBoundingBox({ includeLabels: false });
  const side = handle.dataset.side || "right";
  const start = graphHandlePoints(box)[side] || graphHandlePoints(box).right;
  graphState.connectDrag = {
    source: node.id(),
    sourceSide: side,
    start,
    pointer: graphPointFromClient(event.clientX, event.clientY),
    target: null,
  };
  updateGraphConnectDrag(event.clientX, event.clientY);
  updateGraphStatus();
  updateGraphOverlays();
});

window.addEventListener("pointermove", (event) => {
  if (!graphState.connectDrag) return;
  event.preventDefault();
  updateGraphConnectDrag(event.clientX, event.clientY);
});

window.addEventListener("pointerup", async (event) => {
  if (!graphState.connectDrag) return;
  event.preventDefault();
  updateGraphConnectDrag(event.clientX, event.clientY);
  const { source, target } = graphState.connectDrag;
  graphState.connectDrag = null;
  clearGraphConnectTarget();
  updateGraphOverlays();
  if (target) await createGraphRelation(source, target);
});

document.addEventListener("keydown", async (event) => {
  const key = String(event.key || "").toLowerCase();
  if (!event.shiftKey) return;
  if (key !== "delete" && key !== "backspace") return;
  if (isTypingTarget(event.target)) return;
  if (state.view !== "graph" || !graphState.selected) return;
  event.preventDefault();
  await deleteSelectedGraphElement();
}, true);

elts.reload.addEventListener("click", loadTasks);
elts.cancelEdit.addEventListener("click", resetForm);

resetForm();
loadTasks();
initPubsub();
