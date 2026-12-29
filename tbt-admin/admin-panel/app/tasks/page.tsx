"use client";

import { useState, useRef, useEffect, useMemo, Fragment } from "react";
import {
  Plus, Pencil, Trash2, X, Loader2, CheckSquare, Star, Clock, Zap, Search,
  ChevronDown, ChevronRight, BookOpen, Calendar, ListChecks, Save, GripVertical,
  ClipboardList, Check, Eye, RefreshCw, Map as MapIcon, Filter, Archive, ArchiveRestore,
} from "lucide-react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import {
  useListTasks, useCreateTaskInitiative, useUpdateTask, useDeleteTask, useArchiveTasks, useRestoreTasks, TaskInitiativeInput,
  useListBatchTasks, useCreateBatchTask, useUpdateBatchTask, useDeleteBatchTask,
  useReorderBatchTasks, useMigrateJsonTasks, useGetAllBatchTasks,
} from "@/lib/hooks/useTasks";
import { SubmissionsPanel } from "./SubmissionsPanel";
import { MilestoneMapPanel } from "./MilestoneMapPanel";
import { ArchiveTasksDialog } from "./ArchiveTasksDialog";
import { applyTaskFilters, groupTasks, taskMilestoneName, EMPTY_TASK_FILTERS, TASK_GROUP_BY_OPTIONS, type TaskFilters, type TaskGroupBy } from "./taskPivot";
import {
  useListPrograms, useCreateProgram, useUpdateProgram, useDeleteProgram,
  useListBatches, useListBatchDays,
} from "@/lib/hooks/useTbt";
import { useListMembers } from "@/lib/hooks/useMembers";
import { toast } from "react-hot-toast";
import { cn } from "@/lib/utils";

const PROOF_TYPES = ["watch", "text", "image", "video", "link", "file"];

const emptyTaskForm = (): Partial<TaskInitiativeInput> => ({
  programId: "",
  dayNumber: 1,
  title: "",
  description: "",
  deliverables: "",
  contentUrl: "",
  basePoints: 100,
  proofType: "text",
  estimatedMinutes: 15,
  timerSeconds: null,
  isMilestone: false,
  milestoneLabel: "",
  bonusPoints: 0,
  sortOrder: 0,
  memberId: null,
});

const emptyProgramForm = () => ({
  name: "",
  description: "",
  durationDays: 90,
  allowedModules: [] as string[],
});

const emptyInlineTaskForm = () => ({
  title: "",
  description: "",
  deliverables: "",
  contentUrl: "",
  basePoints: 50,
  proofType: "text",
  estimatedMinutes: 15,
  timerSeconds: null as number | null,
  isMilestone: false,
  milestoneLabel: "",
  bonusPoints: 0,
  sortOrder: 0,
  isRequired: true,
  isActive: true,
});

type Tab = "tasks" | "programs" | "batch-checklist" | "submissions" | "overview" | "milestone-map";

export default function TasksPage() {
  const [activeTab, setActiveTab] = useState<Tab>("overview");
  // ?tab=submissions (e.g. from a member's Tasks tab) opens that tab.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t === "submissions" || t === "tasks" || t === "programs" || t === "batch-checklist") setActiveTab(t);
  }, []);

  // ── Task Initiative state ─────────────────────────────────────────────────────
  const [programFilter, setProgramFilter] = useState("");
  const [search, setSearch] = useState("");
  const [taskFilters, setTaskFilters] = useState<TaskFilters>(EMPTY_TASK_FILTERS);
  const [groupBy, setGroupBy] = useState<TaskGroupBy>("");
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<any | null>(null);
  const [deletingTaskId, setDeletingTaskId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  // Kept while searching and filtering, so a selection can be built up in steps.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [taskForm, setTaskForm] = useState<Partial<TaskInitiativeInput>>(emptyTaskForm());
  const [memberSearch, setMemberSearch] = useState("");

  // ── Program state ─────────────────────────────────────────────────────────────
  const [programModalOpen, setProgramModalOpen] = useState(false);
  const [editingProgram, setEditingProgram] = useState<any | null>(null);
  const [deletingProgramId, setDeletingProgramId] = useState<string | null>(null);
  const [programForm, setProgramForm] = useState(emptyProgramForm());

  // ── Batch Checklist state ─────────────────────────────────────────────────────
  const [selectedBatchId, setSelectedBatchId] = useState("");
  const [expandedDays, setExpandedDays] = useState<Set<number>>(new Set());
  const [inlineModal, setInlineModal] = useState<{ dayNumber: number; task?: any } | null>(null);
  const [inlineForm, setInlineForm] = useState<ReturnType<typeof emptyInlineTaskForm>>(emptyInlineTaskForm());
  const [deletingInlineTask, setDeletingInlineTask] = useState<{ batchId: string; taskId: string } | null>(null);
  // drag-to-reorder per day: localMap stores reordered tasks for dirty days
  const [localTasksMap, setLocalTasksMap] = useState<Record<number, any[]>>({});
  const [dirtyDayOrders, setDirtyDayOrders] = useState<Set<number>>(new Set());
  const dragFrom = useRef<{ dayNumber: number; idx: number } | null>(null);
  const [dragOverMap, setDragOverMap] = useState<Record<number, number>>({});


  // ── Hooks ─────────────────────────────────────────────────────────────────────
  const { data: tasksData, isLoading: tasksLoading } = useListTasks(
    programFilter || showArchived
      ? { ...(programFilter && { programId: programFilter }), ...(showArchived && { archived: true }) }
      : undefined,
  );
  const { data: programsData, isLoading: programsLoading } = useListPrograms();
  const { data: membersData, isLoading: membersLoading } = useListMembers(
    { page: 1, limit: 50, search: memberSearch, status: "active" },
    { enabled: taskModalOpen },
  );
  const { data: batchesData } = useListBatches();
  const { data: batchDaysData } = useListBatchDays(selectedBatchId);
  const { data: batchTasksData } = useListBatchTasks(selectedBatchId);
  const { data: checklistAllTasksData, isLoading: checklistAllLoading } = useGetAllBatchTasks(selectedBatchId);


  const createTask    = useCreateTaskInitiative();
  const updateTask    = useUpdateTask();
  const deleteTask    = useDeleteTask();
  const archiveTasks  = useArchiveTasks();
  const restoreTasks  = useRestoreTasks();
  const createProgram = useCreateProgram();
  const updateProgram = useUpdateProgram();
  const deleteProgram = useDeleteProgram();

  const createInlineTask   = useCreateBatchTask();
  const updateInlineTask   = useUpdateBatchTask();
  const deleteInlineTask   = useDeleteBatchTask();
  const reorderInlineTasks = useReorderBatchTasks();
  const migrateJson        = useMigrateJsonTasks();

  const tasks: any[]    = useMemo(() => (tasksData as any)?.data || tasksData || [], [tasksData]);
  const programs: any[] = (programsData as any)?.data || programsData || [];
  const batches: any[]  = (batchesData as any)?.data  || batchesData  || [];
  const batchDays: any[] = (batchDaysData as any)?.data || batchDaysData || [];
  const checklistAllTasks: any[] = checklistAllTasksData ?? [];
  const members: any[] = (membersData as any)?.data || [];

  const filteredTasks = useMemo(() => applyTaskFilters(tasks, search, taskFilters), [tasks, search, taskFilters]);
  const taskGroups = useMemo(() => groupTasks(filteredTasks, groupBy), [filteredTasks, groupBy]);
  const milestoneOptions = useMemo(
    () => Array.from(new Set(tasks.map(taskMilestoneName).filter((x): x is string => !!x))).sort((a, b) => a.localeCompare(b)),
    [tasks],
  );
  const proofOptions = useMemo(() => Array.from(new Set(tasks.map((t: any) => t.proofType).filter(Boolean))).sort() as string[], [tasks]);
  const activeFilterCount = Object.values(taskFilters).filter(Boolean).length;
  const setTaskFilter = <K extends keyof TaskFilters>(k: K, v: TaskFilters[K]) => setTaskFilters((f) => ({ ...f, [k]: v }));
  // Only loaded tasks count: one deleted or archived elsewhere drops out by itself.
  const selectedTasks = useMemo(() => tasks.filter((t: any) => selectedIds.has(t.id)), [tasks, selectedIds]);
  const allSelected = (list: any[]) => list.length > 0 && list.every((t) => selectedIds.has(t.id));
  const setSelected = (list: any[], on: boolean) => setSelectedIds((prev) => {
    const next = new Set(prev);
    for (const t of list) { if (on) next.add(t.id); else next.delete(t.id); }
    return next;
  });
  const clearSelection = () => setSelectedIds(new Set());
  const toggleGroup = (key: string) => setCollapsedGroups((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  // Reset local reorder state when batch changes or server data refreshes
  useEffect(() => {
    setLocalTasksMap({});
    setDirtyDayOrders(new Set());
  }, [selectedBatchId, checklistAllTasksData]);

  // ── Helpers ────────────────────────────────────────────────────────────────────
  function inlineTasksForDay(dayNumber: number): any[] {
    if (dirtyDayOrders.has(dayNumber)) {
      return localTasksMap[dayNumber] ?? [];
    }
    return checklistAllTasks
      .filter((t: any) => t.source === 'batch' && t.dayNumber === dayNumber)
      .sort((a: any, b: any) => a.sortOrder - b.sortOrder);
  }

  function programTasksForDay(dayNumber: number): any[] {
    return checklistAllTasks
      .filter((t: any) => t.source === 'program' && t.dayNumber === dayNumber)
      .sort((a: any, b: any) => a.sortOrder - b.sortOrder);
  }

  // ── Task Initiative handlers ──────────────────────────────────────────────────
  const setTaskField = (key: keyof TaskInitiativeInput, value: any) =>
    setTaskForm(f => ({ ...f, [key]: value }));

  const openCreateTask = () => {
    setEditingTask(null);
    setMemberSearch("");
    setTaskForm({ ...emptyTaskForm(), programId: programFilter || "" });
    setTaskModalOpen(true);
  };

  const openEditTask = (task: any) => {
    setEditingTask(task);
    setMemberSearch("");
    setTaskForm({
      programId:        task.programId  || "",
      stepId:           task.stepId     ?? undefined,
      dayNumber:        task.dayNumber,
      title:            task.title,
      description:      task.description  || "",
      deliverables:     task.deliverables || "",
      contentUrl:       task.contentUrl   || "",
      basePoints:       task.basePoints,
      proofType:        task.proofType,
      estimatedMinutes: task.estimatedMinutes,
      timerSeconds:     task.timerSeconds ?? null,
      isMilestone:      task.isMilestone,
      milestoneLabel:   task.milestoneLabel || "",
      bonusPoints:      task.bonusPoints,
      sortOrder:        task.sortOrder,
      memberId:         task.memberId ?? null,
    });
    setTaskModalOpen(true);
  };

  const handleTaskSubmit = async () => {
    if (!taskForm.title?.trim()) { toast.error("Title is required"); return; }
    if (!taskForm.programId)     { toast.error("Program is required"); return; }
    if (!taskForm.dayNumber || taskForm.dayNumber < 1) { toast.error("Day must be ≥ 1"); return; }
    try {
      if (editingTask) {
        const { programId, ...rest } = taskForm;
        await updateTask.mutateAsync({ id: editingTask.id, data: rest });
        toast.success("Task updated");
      } else {
        await createTask.mutateAsync(taskForm as TaskInitiativeInput);
        toast.success("Task created");
      }
      setTaskModalOpen(false);
    } catch (err: any) {
      toast.error(err.message || "Failed to save task");
    }
  };

  const handleArchiveChange = async (ids: string[]) => {
    try {
      const { changed, skipped } = await (showArchived ? restoreTasks : archiveTasks).mutateAsync(ids);
      const n = `${changed} task${changed === 1 ? "" : "s"}`;
      toast.success(showArchived ? `${n} restored` : `${n} archived`);
      if (skipped > 0) toast(`${skipped} not changed${showArchived ? "" : ": already archived, or a stage of a multi-stage process"}`);
      setArchiveOpen(false);
      clearSelection();
    } catch (err: any) {
      toast.error(err?.message || "Could not update the tasks");
    }
  };

  const handleTaskDelete = async (id: string) => {
    try {
      await deleteTask.mutateAsync(id);
      toast.success("Task deleted");
      setDeletingTaskId(null);
    } catch {
      toast.error("Failed to delete task");
    }
  };

  // ── Program handlers ──────────────────────────────────────────────────────────
  const setProgramField = (key: string, value: any) =>
    setProgramForm(f => ({ ...f, [key]: value }));

  const openCreateProgram = () => {
    setEditingProgram(null);
    setProgramForm(emptyProgramForm());
    setProgramModalOpen(true);
  };

  const openEditProgram = (prog: any) => {
    setEditingProgram(prog);
    setProgramForm({
      name:           prog.name           || "",
      description:    prog.description    || "",
      durationDays:   prog.durationDays   ?? 90,
      allowedModules: Array.isArray(prog.allowedModules) ? prog.allowedModules : [],
    });
    setProgramModalOpen(true);
  };

  const handleProgramSubmit = async () => {
    if (!programForm.name.trim()) { toast.error("Program name is required"); return; }
    try {
      if (editingProgram) {
        await updateProgram.mutateAsync({ id: editingProgram.id, data: programForm });
        toast.success("Program updated");
      } else {
        await createProgram.mutateAsync(programForm);
        toast.success("Program created");
      }
      setProgramModalOpen(false);
    } catch (err: any) {
      toast.error(err.message || "Failed to save program");
    }
  };

  const handleProgramDelete = async (id: string) => {
    try {
      await deleteProgram.mutateAsync(id);
      toast.success("Program deleted");
      setDeletingProgramId(null);
    } catch {
      toast.error("Failed to delete program");
    }
  };

  // ── Batch Checklist handlers ──────────────────────────────────────────────────
  function toggleDayExpand(dayNumber: number) {
    setExpandedDays(prev => {
      const next = new Set(prev);
      if (next.has(dayNumber)) next.delete(dayNumber); else next.add(dayNumber);
      return next;
    });
  }

  function openAddInlineTask(dayNumber: number) {
    setInlineForm({ ...emptyInlineTaskForm(), sortOrder: inlineTasksForDay(dayNumber).length });
    setInlineModal({ dayNumber });
  }

  function openEditInlineTask(dayNumber: number, task: any) {
    setInlineForm({
      title:            task.title,
      description:      task.description      || "",
      deliverables:     task.deliverables     || "",
      contentUrl:       task.contentUrl       || "",
      basePoints:       task.basePoints       ?? 50,
      proofType:        task.proofType        || "text",
      estimatedMinutes: task.estimatedMinutes ?? 15,
      timerSeconds:     task.timerSeconds     ?? null,
      isMilestone:      task.isMilestone      ?? false,
      milestoneLabel:   task.milestoneLabel   || "",
      bonusPoints:      task.bonusPoints      ?? 0,
      sortOrder:        task.sortOrder        ?? 0,
      isRequired:       task.isRequired       ?? true,
      isActive:         task.isActive         ?? true,
    });
    setInlineModal({ dayNumber, task });
  }

  const handleInlineTaskSubmit = async () => {
    if (!inlineForm.title.trim()) { toast.error("Title is required"); return; }
    if (!inlineModal) return;
    try {
      if (inlineModal.task) {
        await updateInlineTask.mutateAsync({
          batchId: selectedBatchId,
          taskId:  inlineModal.task.id,
          data:    inlineForm,
        });
        toast.success("Task updated");
      } else {
        await createInlineTask.mutateAsync({
          batchId: selectedBatchId,
          data: { ...inlineForm, dayNumber: inlineModal.dayNumber },
        });
        toast.success("Task added");
      }
      setInlineModal(null);
    } catch (err: any) {
      toast.error(err.message || "Failed to save task");
    }
  };

  const handleInlineTaskDelete = async () => {
    if (!deletingInlineTask) return;
    try {
      const result: any = await deleteInlineTask.mutateAsync(deletingInlineTask);
      toast.success(result?.deactivated
        ? "Task has submissions — deactivated instead of deleted"
        : "Task deleted");
      setDeletingInlineTask(null);
    } catch {
      toast.error("Failed to delete task");
    }
  };

  const handleToggleInlineTaskActive = async (task: any) => {
    try {
      await updateInlineTask.mutateAsync({
        batchId: selectedBatchId,
        taskId: task.id,
        data: { isActive: !task.isActive },
      });
      toast.success(task.isActive ? "Task deactivated" : "Task activated");
    } catch {
      toast.error("Failed to update task");
    }
  };

  // DnD reorder
  function onDragStart(dayNumber: number, idx: number) {
    dragFrom.current = { dayNumber, idx };
  }

  function onDragOverItem(dayNumber: number, idx: number) {
    setDragOverMap(m => ({ ...m, [dayNumber]: idx }));
  }

  function onDropItem(dayNumber: number, dropIdx: number) {
    const from = dragFrom.current;
    if (!from || from.dayNumber !== dayNumber || from.idx === dropIdx) {
      setDragOverMap(m => { const n = { ...m }; delete n[dayNumber]; return n; });
      dragFrom.current = null;
      return;
    }
    const current = [...inlineTasksForDay(dayNumber)];
    const [moved] = current.splice(from.idx, 1);
    current.splice(dropIdx, 0, moved);
    setLocalTasksMap(m => ({ ...m, [dayNumber]: current }));
    setDirtyDayOrders(s => new Set(s).add(dayNumber));
    setDragOverMap(m => { const n = { ...m }; delete n[dayNumber]; return n; });
    dragFrom.current = null;
  }

  const handleSaveOrder = async (dayNumber: number) => {
    const ordered = localTasksMap[dayNumber] ?? [];
    try {
      await reorderInlineTasks.mutateAsync({
        batchId: selectedBatchId,
        ids: ordered.map((t: any) => t.id),
      });
      toast.success(`Day ${dayNumber} order saved`);
      setDirtyDayOrders(s => { const n = new Set(s); n.delete(dayNumber); return n; });
    } catch {
      toast.error("Failed to save order");
    }
  };

  const handleMigrateJson = async () => {
    if (!selectedBatchId) return;
    try {
      const res: any = await migrateJson.mutateAsync(selectedBatchId);
      toast.success(`Migrated ${res?.created ?? 0} tasks from JSON`);
    } catch (err: any) {
      toast.error(err.message || "Migration failed");
    }
  };

  const isSavingTask    = createTask.isPending    || updateTask.isPending;
  const isSavingProgram = createProgram.isPending || updateProgram.isPending;
  const isSavingInline  = createInlineTask.isPending || updateInlineTask.isPending;
  const selectedBatch   = batches.find((b: any) => b.id === selectedBatchId);

  // Day numbers to render in Batch Checklist — union of snapshotDays range + any day numbers from tasks
  const checklistDayNumbers = useMemo(() => {
    const totalDays = selectedBatch?.snapshotDays ?? 0;
    const dayNums = new Set<number>([
      ...Array.from({ length: totalDays }, (_, i) => i + 1),
      ...checklistAllTasks.map((t: any) => Number(t.dayNumber)),
    ]);
    return Array.from(dayNums).sort((a, b) => a - b);
  }, [selectedBatch?.snapshotDays, checklistAllTasks]);

  // BatchDay records indexed by dayNumber for title lookups
  const batchDaysByNumber = useMemo(
    () => Object.fromEntries(batchDays.map((d: any) => [d.dayNumber, d])),
    [batchDays],
  );

  return (
    <DashboardLayout>
      <div className="space-y-6 font-sans">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex gap-3 items-start">
            <div className="w-1 bg-[#dc2626] rounded-full min-h-[44px]" />
            <div>
              <h1 className="font-rajdhani text-2xl font-bold tracking-tight text-[#f0f0f0] uppercase">Tasks</h1>
              <p className="text-[12px] text-[#888] font-medium uppercase tracking-[1px] font-rajdhani">Manage programs, task initiatives, per-day checklists and submission reviews.</p>
            </div>
          </div>
          {activeTab === "tasks" && (
            <button
              onClick={openCreateTask}
              className="flex items-center justify-center gap-2 bg-[#dc2626] text-white px-6 py-2.5 rounded-md font-rajdhani font-bold text-[13px] tracking-[1.5px] uppercase hover:bg-red-700 transition-all shadow-[0_0_20px_rgba(220,38,38,0.2)] active:scale-95 shrink-0"
            >
              <Plus size={16} strokeWidth={3} />
              Add Task
            </button>
          )}
          {activeTab === "programs" && (
            <button
              onClick={openCreateProgram}
              className="flex items-center justify-center gap-2 bg-[#dc2626] text-white px-6 py-2.5 rounded-md font-rajdhani font-bold text-[13px] tracking-[1.5px] uppercase hover:bg-red-700 transition-all shadow-[0_0_20px_rgba(220,38,38,0.2)] active:scale-95 shrink-0"
            >
              <Plus size={16} strokeWidth={3} />
              Add Program
            </button>
          )}
        </div>

        {/* Tabs — swipe sideways on phones, wrap onto a second row when they don't fit above that */}
        <div className="flex gap-x-1 border-b border-[#2a2a2a] overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:flex-wrap md:overflow-visible [&>*]:shrink-0">
          {(["overview", "submissions", "tasks", "milestone-map", "programs", "batch-checklist"] as Tab[]).map((tab) => (
            <button
              key={tab}
              onClick={(ev) => {
                setActiveTab(tab);
                ev.currentTarget.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
              }}
              className={cn(
                "flex items-center gap-2 px-3 xl:px-5 py-2.5 text-[12px] font-bold font-rajdhani uppercase tracking-widest border-b-2 md:-mb-px transition-all",
                activeTab === tab
                  ? "text-[#dc2626] border-[#dc2626]"
                  : "text-[#666] border-transparent hover:text-[#a0a0a0]"
              )}
            >
              {tab === "tasks"           && <CheckSquare size={14} />}
              {tab === "programs"        && <BookOpen size={14} />}
              {tab === "batch-checklist" && <ListChecks size={14} />}
              {tab === "submissions"     && <ClipboardList size={14} />}
              {tab === "overview"        && <Eye size={14} />}
              {tab === "milestone-map"   && <MapIcon size={14} />}
              {tab === "tasks"           ? "Tasks"
               : tab === "milestone-map"   ? "Milestone Map"
               : tab === "programs"        ? "Programs"
               : tab === "batch-checklist" ? "Batch Checklist"
               : tab === "submissions"     ? "Submissions"
               :                             "Overview"}
            </button>
          ))}
        </div>

        {/* ── TASKS TAB ─────────────────────────────────────────────────────────── */}
        {activeTab === "tasks" && (
          <>
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative sm:flex-1 sm:max-w-xs">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#666]" />
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search tasks…"
                  className="w-full bg-[#181818] border border-[#2a2a2a] rounded-lg h-10 pl-9 pr-4 text-sm text-white outline-none focus:border-[#dc2626] transition-all"
                />
              </div>
              <div className="relative">
                <select
                  value={programFilter}
                  onChange={e => { setProgramFilter(e.target.value); clearSelection(); }}
                  className="w-full sm:w-auto bg-[#181818] border border-[#2a2a2a] rounded-lg h-10 pl-4 pr-9 text-sm text-white outline-none focus:border-[#dc2626] appearance-none cursor-pointer"
                >
                  <option value="">All Programs</option>
                  {programs.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <ChevronDown size={13} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#666] pointer-events-none" />
              </div>
              <button
                onClick={() => { setShowArchived(v => !v); clearSelection(); }}
                aria-pressed={showArchived}
                className={cn(
                  "flex items-center justify-center gap-2 h-10 px-4 rounded-lg border text-[12px] font-bold font-rajdhani uppercase tracking-widest transition-all",
                  showArchived ? "border-[#dc2626] text-[#dc2626] bg-[#dc2626]/10" : "border-[#2a2a2a] text-[#a0a0a0] bg-[#181818] hover:text-white",
                )}
              >
                <Archive size={14} /> {showArchived ? "Showing archived" : "Archived"}
              </button>
            </div>

            {/* Pivot-style filters + group by */}
            <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl p-3 grid grid-cols-2 sm:flex sm:flex-wrap items-end gap-3">
              <div className="col-span-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani self-center">
                <Filter size={12} /> Filters{activeFilterCount > 0 && <span className="text-[#dc2626]">({activeFilterCount})</span>}
              </div>
              <div className="col-span-2">
                <label className="block text-[10px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">Day</label>
                <div className="flex items-center gap-1">
                  <input type="number" min={1} value={taskFilters.dayFrom} onChange={e => setTaskFilter("dayFrom", e.target.value)} placeholder="From"
                    className="flex-1 min-w-0 sm:flex-none sm:w-20 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-2 text-sm text-white outline-none focus:border-[#dc2626]" />
                  <span className="text-[#555]">–</span>
                  <input type="number" min={1} value={taskFilters.dayTo} onChange={e => setTaskFilter("dayTo", e.target.value)} placeholder="To"
                    className="flex-1 min-w-0 sm:flex-none sm:w-20 bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-2 text-sm text-white outline-none focus:border-[#dc2626]" />
                </div>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">Proof</label>
                <select value={taskFilters.proof} onChange={e => setTaskFilter("proof", e.target.value)}
                  className="w-full sm:w-auto bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-2 text-sm text-white outline-none focus:border-[#dc2626]">
                  <option value="">All</option>
                  {proofOptions.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">Milestone</label>
                <select value={taskFilters.milestone} onChange={e => setTaskFilter("milestone", e.target.value)}
                  className="w-full sm:w-auto sm:max-w-[180px] bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-2 text-sm text-white outline-none focus:border-[#dc2626]">
                  <option value="">All</option>
                  <option value="__any">Any milestone</option>
                  <option value="__none">No milestone</option>
                  {milestoneOptions.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">Belongs to</label>
                <select value={taskFilters.owner} onChange={e => setTaskFilter("owner", e.target.value as TaskFilters["owner"])}
                  className="w-full sm:w-auto bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-2 text-sm text-white outline-none focus:border-[#dc2626]">
                  <option value="">Anything</option>
                  <option value="program">A program</option>
                  <option value="batch">A batch</option>
                  <option value="lesson">A course lesson</option>
                  <option value="none">Nothing (unlinked)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">Assigned to</label>
                <select value={taskFilters.assigned} onChange={e => setTaskFilter("assigned", e.target.value as TaskFilters["assigned"])}
                  className="w-full sm:w-auto bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-2 text-sm text-white outline-none focus:border-[#dc2626]">
                  <option value="">Everyone</option>
                  <option value="global">All members (global)</option>
                  <option value="member">One member only</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-widest text-[#606060] font-rajdhani mb-1">Group by</label>
                <select value={groupBy} onChange={e => { setGroupBy(e.target.value as TaskGroupBy); setCollapsedGroups(new Set()); }}
                  className="w-full sm:w-auto bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-9 px-2 text-sm text-white outline-none focus:border-[#dc2626]">
                  {TASK_GROUP_BY_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div className="col-span-2 sm:ml-auto flex items-center justify-between gap-3 self-center">
                <span className="text-[12px] text-[#888]">{filteredTasks.length} of {tasks.length} tasks</span>
                {(activeFilterCount > 0 || groupBy || search) && (
                  <button onClick={() => { setTaskFilters(EMPTY_TASK_FILTERS); setGroupBy(""); setSearch(""); setCollapsedGroups(new Set()); }}
                    className="text-[11px] text-[#dc2626] font-bold font-rajdhani uppercase tracking-widest hover:underline">Clear</button>
                )}
              </div>
            </div>

            {selectedTasks.length > 0 && (
              <div className="sticky top-2 z-20 bg-[#1a1a1a] border border-[#dc2626]/40 rounded-xl px-4 py-3 flex flex-wrap items-center gap-3 shadow-xl">
                <span className="text-[13px] text-[#f0f0f0] font-medium">{selectedTasks.length} selected</span>
                <button onClick={clearSelection} className="text-[11px] text-[#a0a0a0] font-bold font-rajdhani uppercase tracking-widest hover:text-white">Clear selection</button>
                <button onClick={() => setArchiveOpen(true)}
                  className="ml-auto flex items-center gap-2 bg-[#dc2626] text-white px-4 py-2 rounded-md font-rajdhani font-bold text-[12px] tracking-widest uppercase hover:bg-red-700 transition-all">
                  {showArchived ? <ArchiveRestore size={14} /> : <Archive size={14} />} {showArchived ? "Restore" : "Archive"}
                </button>
              </div>
            )}

            {programs.length === 0 && !programsLoading && (
              <div className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl px-5 py-4 flex items-center gap-3">
                <BookOpen size={18} className="text-[#dc2626] shrink-0" />
                <p className="text-[13px] text-[#888]">
                  No programs yet. Switch to{" "}
                  <button onClick={() => setActiveTab("programs")} className="text-[#dc2626] font-bold underline">Programs</button>{" "}
                  to create one before adding tasks.
                </p>
              </div>
            )}

            <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
              {tasksLoading ? (
                <div className="flex items-center justify-center py-20"><Loader2 size={32} className="animate-spin text-[#dc2626]" /></div>
              ) : filteredTasks.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 gap-3">
                  <CheckSquare size={36} className="text-[#333]" />
                  <p className="text-[#555] font-rajdhani font-bold uppercase tracking-widest text-sm">{showArchived ? "No archived tasks" : "No tasks found"}</p>
                  {!showArchived && <button onClick={openCreateTask} className="text-[#dc2626] text-[12px] font-bold font-rajdhani uppercase tracking-widest hover:underline">+ Add your first task</button>}
                </div>
              ) : (
                // Below xl there is no room for eight columns: Program … Milestone move
                // under the title, so Edit / Delete are always reachable.
                <table className="w-full table-fixed">
                  <thead>
                    <tr className="border-b border-[#222]">
                      <th className="w-10 pl-3 xl:pl-4 py-4 text-left">
                        <input type="checkbox" aria-label="Select all shown tasks" title="Select all shown tasks" checked={allSelected(filteredTasks)}
                          onChange={e => setSelected(filteredTasks, e.target.checked)} className="w-4 h-4 accent-[#dc2626] cursor-pointer align-middle" />
                      </th>
                      {([
                        ["Day", "w-14 xl:w-20"], ["Title", ""],
                        ["Program", "hidden xl:table-cell xl:w-[14%]"], ["Proof", "hidden xl:table-cell xl:w-24"],
                        ["Points", "hidden xl:table-cell xl:w-24"], ["Est.", "hidden xl:table-cell xl:w-20"],
                        ["Milestone", "hidden xl:table-cell xl:w-[14%]"], ["", "w-20 xl:w-24"],
                      ] as const).map(([h, w]) => (
                        <th key={h} className={cn(w, "px-3 xl:px-4 py-4 text-left text-[10px] uppercase tracking-[2px] text-[#666] font-bold font-rajdhani")}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {taskGroups.map((group) => (
                      <Fragment key={group.key}>
                      {groupBy && (
                        <tr className="bg-[#141414] border-b border-[#222] cursor-pointer hover:bg-[#1a1a1a]" onClick={() => toggleGroup(group.key)}>
                          <td className="pl-3 xl:pl-4 py-2.5" onClick={e => e.stopPropagation()}>
                            <input type="checkbox" aria-label={`Select all in ${group.label}`} checked={allSelected(group.tasks)}
                              onChange={e => setSelected(group.tasks, e.target.checked)} className="w-4 h-4 accent-[#dc2626] cursor-pointer align-middle" />
                          </td>
                          {/* Two cells because the column count changes at xl */}
                          {([[3, "xl:hidden"], [8, "hidden xl:table-cell"]] as const).map(([span, show]) => (
                          <td key={span} colSpan={span} className={cn(show, "px-3 xl:px-4 py-2.5")}>
                            <div className="flex items-center gap-2">
                              {collapsedGroups.has(group.key) ? <ChevronRight size={14} className="text-[#666] shrink-0" /> : <ChevronDown size={14} className="text-[#666] shrink-0" />}
                              <span className="text-[12px] font-bold font-rajdhani uppercase tracking-widest text-[#f0f0f0] min-w-0 break-words">{group.label}</span>
                              <span className="text-[11px] text-[#666] shrink-0">· {group.tasks.length} task{group.tasks.length === 1 ? "" : "s"} · {group.points} pts</span>
                            </div>
                          </td>
                          ))}
                        </tr>
                      )}
                      {!collapsedGroups.has(group.key) && group.tasks.map((task: any) => (
                      <tr key={task.id} className="border-b border-[#1e1e1e] hover:bg-[#1f1f1f] transition-colors">
                        <td className="pl-3 xl:pl-4 py-5 align-top xl:align-middle">
                          <input type="checkbox" aria-label={`Select ${task.title}`} checked={selectedIds.has(task.id)}
                            onChange={e => setSelected([task], e.target.checked)} className="w-4 h-4 accent-[#dc2626] cursor-pointer align-middle" />
                        </td>
                        <td className="px-3 xl:px-4 py-3.5 align-top xl:align-middle">
                          <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#dc2626]/10 text-[#dc2626] text-[12px] font-bold font-rajdhani">{task.dayNumber}</span>
                        </td>
                        <td className="px-3 xl:px-4 py-3.5 align-top xl:align-middle">
                          <p className="text-[13px] text-[#f0f0f0] font-medium break-words">{task.title}</p>
                          {task.description && <p className="text-[11px] text-[#666] mt-0.5 line-clamp-1 break-all">{task.description}</p>}
                          {task.submissionCount > 0 && <p className="text-[11px] text-blue-400 mt-0.5">{task.submissionCount} submission{task.submissionCount === 1 ? "" : "s"}</p>}
                          <div className="xl:hidden mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#888]">
                            <span className="px-1.5 py-0.5 rounded-md bg-[#1a1a1a] border border-[#2a2a2a] text-[10px] uppercase tracking-wider font-rajdhani font-bold">{task.proofType}</span>
                            <span className="flex items-center gap-1"><Zap size={11} className="text-yellow-500" />{task.basePoints}{task.bonusPoints > 0 && <span className="text-green-400">+{task.bonusPoints}</span>}</span>
                            <span className="flex items-center gap-1"><Clock size={11} />{task.estimatedMinutes}m</span>
                            {taskMilestoneName(task) && (
                              <span className="flex items-center gap-1 text-yellow-400 font-bold font-rajdhani uppercase"><Star size={11} className="fill-yellow-400 shrink-0" />{taskMilestoneName(task)}</span>
                            )}
                            {task.program?.name && <span>{task.program.name}</span>}
                          </div>
                        </td>
                        <td className="hidden xl:table-cell px-4 py-3.5 break-words"><span className="text-[12px] text-[#a0a0a0]">{task.program?.name || "—"}</span></td>
                        <td className="hidden xl:table-cell px-4 py-3.5 break-words">
                          <span className="px-2 py-0.5 rounded-md bg-[#1a1a1a] border border-[#2a2a2a] text-[11px] text-[#a0a0a0] uppercase tracking-wider font-rajdhani font-bold">{task.proofType}</span>
                        </td>
                        <td className="hidden xl:table-cell px-4 py-3.5 break-words">
                          <div className="flex items-center gap-1">
                            <Zap size={12} className="text-yellow-500" />
                            <span className="text-[13px] text-[#f0f0f0] font-medium">{task.basePoints}</span>
                            {task.bonusPoints > 0 && <span className="text-[11px] text-green-400">+{task.bonusPoints}</span>}
                          </div>
                        </td>
                        <td className="hidden xl:table-cell px-4 py-3.5 break-words"><div className="flex items-center gap-1 text-[12px] text-[#888]"><Clock size={11} />{task.estimatedMinutes}m</div></td>
                        <td className="hidden xl:table-cell px-4 py-3.5 break-words">
                          {taskMilestoneName(task) ? (
                            <div className="flex items-center gap-1"><Star size={13} className="text-yellow-400 fill-yellow-400" /><span className="text-[11px] text-yellow-400 font-bold font-rajdhani uppercase">{taskMilestoneName(task)}</span></div>
                          ) : <span className="text-[#444] text-[12px]">—</span>}
                        </td>
                        <td className="px-3 xl:px-4 py-3.5 align-top xl:align-middle">
                          {!showArchived && <div className="flex items-center gap-1 xl:gap-2 justify-end">
                            <button onClick={() => openEditTask(task)} className="p-1.5 rounded-lg text-[#666] hover:text-[#f0f0f0] hover:bg-[#2a2a2a] transition-all"><Pencil size={13} /></button>
                            <button onClick={() => setDeletingTaskId(task.id)} className="p-1.5 rounded-lg text-[#666] hover:text-red-400 hover:bg-red-900/20 transition-all"><Trash2 size={13} /></button>
                          </div>}
                        </td>
                      </tr>
                      ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}

        {/* ── MILESTONE MAP TAB ─────────────────────────────────────────────────── */}
        {activeTab === "milestone-map" && <MilestoneMapPanel programs={programs} batches={batches} />}

        {/* ── PROGRAMS TAB ──────────────────────────────────────────────────────── */}
        {activeTab === "programs" && (
          <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden">
            {programsLoading ? (
              <div className="flex items-center justify-center py-20"><Loader2 size={32} className="animate-spin text-[#dc2626]" /></div>
            ) : programs.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-20 gap-3">
                <BookOpen size={36} className="text-[#333]" />
                <p className="text-[#555] font-rajdhani font-bold uppercase tracking-widest text-sm">No programs yet</p>
                <button onClick={openCreateProgram} className="text-[#dc2626] text-[12px] font-bold font-rajdhani uppercase tracking-widest hover:underline">+ Create your first program</button>
              </div>
            ) : (
              <table className="w-full table-fixed">
                <thead>
                  <tr className="border-b border-[#222]">
                    {([["Program", ""], ["Duration", "hidden md:table-cell w-32"], ["Tasks", "hidden md:table-cell w-32"], ["", "w-20 md:w-28"]] as const).map(([h, w]) => (
                      <th key={h} className={cn(w, "px-3 md:px-5 py-4 text-left text-[10px] uppercase tracking-[2px] text-[#666] font-bold font-rajdhani")}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {programs.map((prog, i) => {
                    const taskCount: number = (prog as any)._count?.tasks ?? 0;
                    const tasksLink = (
                      <button onClick={() => { setActiveTab("tasks"); setProgramFilter(prog.id); }} className="text-[12px] text-[#dc2626] font-bold font-rajdhani uppercase tracking-widest hover:underline">
                        {taskCount} task{taskCount !== 1 ? "s" : ""}
                      </button>
                    );
                    return (
                      <tr key={prog.id} className={cn("border-b border-[#1e1e1e] hover:bg-[#1f1f1f] transition-colors", i === programs.length - 1 && "border-b-0")}>
                        <td className="px-3 md:px-5 py-4">
                          <p className="text-[14px] text-[#f0f0f0] font-semibold">{prog.name}</p>
                          {prog.description && <p className="text-[12px] text-[#666] mt-0.5 line-clamp-2">{prog.description}</p>}
                          <div className="md:hidden mt-1.5 flex items-center gap-4">
                            <span className="flex items-center gap-1.5 text-[12px] text-[#a0a0a0]"><Calendar size={12} className="text-[#666]" />{prog.durationDays ?? 90} days</span>
                            {tasksLink}
                          </div>
                        </td>
                        <td className="hidden md:table-cell px-5 py-4">
                          <div className="flex items-center gap-1.5 text-[13px] text-[#a0a0a0]"><Calendar size={13} className="text-[#666]" />{prog.durationDays ?? 90} days</div>
                        </td>
                        <td className="hidden md:table-cell px-5 py-4">
                          {tasksLink}
                        </td>
                        <td className="px-3 md:px-5 py-4 align-top md:align-middle">
                          <div className="flex items-center gap-2 justify-end">
                            <button onClick={() => openEditProgram(prog)} className="p-1.5 rounded-lg text-[#666] hover:text-[#f0f0f0] hover:bg-[#2a2a2a] transition-all"><Pencil size={13} /></button>
                            <button onClick={() => setDeletingProgramId(prog.id)} className="p-1.5 rounded-lg text-[#666] hover:text-red-400 hover:bg-red-900/20 transition-all"><Trash2 size={13} /></button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* ── BATCH CHECKLIST TAB ───────────────────────────────────────────────── */}
        {activeTab === "batch-checklist" && (
          <>
            <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
              <div className="relative">
                <select
                  value={selectedBatchId}
                  onChange={e => setSelectedBatchId(e.target.value)}
                  className="bg-[#181818] border border-[#2a2a2a] rounded-lg h-10 pl-4 pr-9 text-sm text-white outline-none focus:border-[#dc2626] appearance-none cursor-pointer w-full sm:w-auto sm:min-w-[220px]"
                >
                  <option value="">Select a batch…</option>
                  {batches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
                <ChevronDown size={13} className="absolute right-3 top-1/2 -translate-y-1/2 text-[#666] pointer-events-none" />
              </div>
              {selectedBatch && (
                <span className="text-[12px] text-[#666] font-rajdhani font-bold uppercase tracking-widest">
                  {checklistDayNumbers.length} days · {checklistAllTasks.length} tasks
                </span>
              )}
              {selectedBatchId && (
                <button
                  onClick={handleMigrateJson}
                  disabled={migrateJson.isPending}
                  className="sm:ml-auto flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-[#2a2a2a] bg-[#181818] text-[#888] hover:text-white hover:border-[#444] text-[12px] font-bold font-rajdhani uppercase tracking-wider transition-all disabled:opacity-50"
                  title="Convert legacy JSON tasks in batch days to structured task rows"
                >
                  {migrateJson.isPending ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                  Migrate JSON Tasks
                </button>
              )}
            </div>

            {!selectedBatchId ? (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl flex flex-col items-center justify-center py-20 gap-3">
                <ListChecks size={36} className="text-[#333]" />
                <p className="text-[#555] font-rajdhani font-bold uppercase tracking-widest text-sm">Select a batch to manage its daily tasks</p>
              </div>
            ) : checklistAllLoading ? (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl flex items-center justify-center py-20">
                <Loader2 size={32} className="animate-spin text-[#dc2626]" />
              </div>
            ) : checklistDayNumbers.length === 0 ? (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl flex flex-col items-center justify-center py-16 gap-3">
                <Calendar size={36} className="text-[#333]" />
                <p className="text-[#555] font-rajdhani font-bold uppercase tracking-widest text-sm">No tasks or days configured for this batch</p>
                <p className="text-[#444] text-[12px] text-center px-8">Link a program with tasks to this batch, or add batch-specific tasks below.</p>
              </div>
            ) : (
              <div className="bg-[#181818] border border-[#2a2a2a] rounded-xl overflow-hidden divide-y divide-[#1e1e1e]">
                {checklistDayNumbers.map((dayNum: number) => {
                  const batchDayRecord = batchDaysByNumber[dayNum];
                  const inlineTasks    = inlineTasksForDay(dayNum);
                  const progTasks      = programTasksForDay(dayNum);
                  const isExpanded     = expandedDays.has(dayNum);
                  const isDirty        = dirtyDayOrders.has(dayNum);
                  const totalTasks     = inlineTasks.length + progTasks.length;

                  return (
                    <div key={dayNum}>
                      <button
                        onClick={() => toggleDayExpand(dayNum)}
                        className="w-full flex items-center gap-2 sm:gap-3 px-3 sm:px-5 py-3.5 hover:bg-[#1f1f1f] transition-colors text-left"
                      >
                        <span className={cn("transition-transform duration-150", isExpanded ? "rotate-90" : "rotate-0")}>
                          <ChevronRight size={15} className="text-[#555]" />
                        </span>
                        <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[#dc2626]/10 text-[#dc2626] text-[12px] font-bold font-rajdhani shrink-0">
                          {dayNum}
                        </span>
                        <span className="flex-1 min-w-0 break-words text-[13px] text-[#f0f0f0] font-medium">{batchDayRecord?.title || `Day ${dayNum}`}</span>
                        <div className="flex flex-col items-end sm:flex-row sm:items-center gap-1 sm:gap-3 shrink-0">
                          {isDirty && <span className="w-2 h-2 rounded-full bg-yellow-500" title="Unsaved order" />}
                          {progTasks.length > 0 && (
                            <span className="text-[10px] text-blue-400 font-bold font-rajdhani uppercase tracking-wider px-1.5 py-0.5 rounded bg-blue-950/30">
                              {progTasks.length} inherited
                            </span>
                          )}
                          <span className="text-[12px] text-[#666] font-rajdhani font-bold uppercase tracking-wider">
                            {totalTasks} task{totalTasks !== 1 ? "s" : ""}
                          </span>
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="px-3 sm:px-5 pb-5 pt-2 bg-[#141414] border-t border-[#1e1e1e]">
                          {/* Program tasks — inherited, read-only */}
                          {progTasks.length > 0 && (
                            <div className="mb-3">
                              <p className="text-[10px] font-bold text-blue-400/60 uppercase tracking-widest font-rajdhani mb-1.5 flex items-center gap-1.5">
                                <BookOpen size={10} className="text-blue-400/60" />
                                Inherited from Program
                              </p>
                              <div className="space-y-1">
                                {progTasks.map((task: any, idx: number) => (
                                  <div
                                    key={task.id}
                                    className="flex items-center gap-2 rounded-lg px-2 py-1.5 bg-[#0d1a2e] border border-blue-900/20"
                                  >
                                    <span className="w-5 h-5 rounded bg-blue-900/30 text-[10px] text-blue-400/70 font-bold font-rajdhani flex items-center justify-center shrink-0">
                                      {idx + 1}
                                    </span>
                                    <div className="flex-1 min-w-0">
                                      <p className="text-[13px] text-[#c0c0c0] font-medium break-words sm:truncate">{task.title}</p>
                                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-0.5">
                                        <span className="text-[10px] text-[#555] uppercase font-rajdhani font-bold">{task.proofType}</span>
                                        <span className="text-[10px] text-yellow-600 font-bold">{task.basePoints}pts</span>
                                        {task.isMilestone && <Star size={10} className="text-yellow-400/60 fill-yellow-400/60" />}
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {/* Batch-specific tasks — editable */}
                          <div className="space-y-1.5 mb-3">
                            {progTasks.length > 0 && (
                              <p className="text-[10px] font-bold text-[#555] uppercase tracking-widest font-rajdhani mb-1.5 flex items-center gap-1.5">
                                <ListChecks size={10} />
                                Batch-specific tasks
                              </p>
                            )}
                            {inlineTasks.length === 0 ? (
                              <p className="text-[12px] text-[#555] py-2 text-center font-rajdhani uppercase tracking-wider">No batch tasks yet</p>
                            ) : (
                              inlineTasks.map((task: any, idx: number) => (
                                <div
                                  key={task.id}
                                  className={cn(
                                    "flex items-center gap-2 group rounded-lg px-2 py-1.5 transition-colors",
                                    dragOverMap[dayNum] === idx ? "bg-[#dc2626]/10" : "hover:bg-[#1a1a1a]"
                                  )}
                                  draggable
                                  onDragStart={() => onDragStart(dayNum, idx)}
                                  onDragOver={e => { e.preventDefault(); onDragOverItem(dayNum, idx); }}
                                  onDrop={() => onDropItem(dayNum, idx)}
                                  onDragEnd={() => setDragOverMap(m => { const n = { ...m }; delete n[dayNum]; return n; })}
                                >
                                  <GripVertical size={14} className="text-[#333] shrink-0 cursor-grab" />
                                  <span className="w-5 h-5 rounded bg-[#1a1a1a] border border-[#2a2a2a] text-[10px] text-[#666] font-bold font-rajdhani flex items-center justify-center shrink-0">
                                    {idx + 1}
                                  </span>
                                  <div className={cn("flex-1 min-w-0", task.isActive === false && "opacity-50")}>
                                    <p className="text-[13px] text-[#f0f0f0] font-medium break-words sm:truncate">{task.title}</p>
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-0.5">
                                      <span className="text-[10px] text-[#666] uppercase font-rajdhani font-bold">{task.proofType}</span>
                                      <span className="text-[10px] text-yellow-500 font-bold">{task.basePoints}pts</span>
                                      {task.isMilestone && <Star size={10} className="text-yellow-400 fill-yellow-400" />}
                                      <span className={cn(
                                        "text-[9px] font-bold font-rajdhani uppercase tracking-wider px-1.5 py-0.5 rounded",
                                        task.isRequired === false ? "text-[#888] bg-[#2a2a2a]" : "text-[#dc2626] bg-[#dc2626]/10"
                                      )}>
                                        {task.isRequired === false ? "Optional" : "Required"}
                                      </span>
                                      {task.isActive === false && (
                                        <span className="text-[9px] font-bold font-rajdhani uppercase tracking-wider px-1.5 py-0.5 rounded text-[#888] bg-[#2a2a2a]">
                                          Inactive
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  {/* Hidden until hover only where the device can hover — always shown on touch */}
                                  <div className="flex items-center gap-1 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                                    <button
                                      onClick={() => handleToggleInlineTaskActive(task)}
                                      title={task.isActive === false ? "Activate" : "Deactivate"}
                                      className="p-2 sm:p-1 rounded text-[#666] hover:text-white hover:bg-[#2a2a2a] transition-all"
                                    >
                                      <CheckSquare size={12} />
                                    </button>
                                    <button
                                      onClick={() => openEditInlineTask(dayNum, task)}
                                      className="p-2 sm:p-1 rounded text-[#666] hover:text-white hover:bg-[#2a2a2a] transition-all"
                                    >
                                      <Pencil size={12} />
                                    </button>
                                    <button
                                      onClick={() => setDeletingInlineTask({ batchId: selectedBatchId, taskId: task.id })}
                                      className="p-2 sm:p-1 rounded text-[#666] hover:text-red-400 hover:bg-red-900/20 transition-all"
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                </div>
                              ))
                            )}
                          </div>

                          <div className="flex gap-2">
                            <button
                              onClick={() => openAddInlineTask(dayNum)}
                              className="flex items-center gap-1.5 px-3 h-9 rounded-lg bg-[#1a1a1a] border border-[#2a2a2a] text-[#888] hover:text-white hover:border-[#555] text-[12px] font-bold font-rajdhani uppercase tracking-wider transition-all"
                            >
                              <Plus size={13} />
                              Add Task
                            </button>
                            {isDirty && (
                              <button
                                onClick={() => handleSaveOrder(dayNum)}
                                disabled={reorderInlineTasks.isPending}
                                className="flex items-center gap-1.5 px-3 h-9 rounded-lg bg-[#dc2626] text-white text-[12px] font-bold font-rajdhani uppercase tracking-wider hover:bg-red-700 transition-all disabled:opacity-50"
                              >
                                {reorderInlineTasks.isPending ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />}
                                Save Order
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* ── SUBMISSIONS TAB ───────────────────────────────────────────────────── */}
        {activeTab === "submissions" && <SubmissionsPanel batches={batches} />}

        {/* ── OVERVIEW TAB — recent submissions, paginated ───────────────────────── */}
        {activeTab === "overview" && <SubmissionsPanel batches={batches} variant="recent" />}
      </div>

      {/* ── Task Initiative Create / Edit Modal ──────────────────────────────────── */}
      {taskModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-2xl rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-4 sm:px-7 py-4 sm:py-5 border-b border-[#2a2a2a] flex justify-between items-center bg-[#1a1a1a]">
              <div className="flex items-center gap-3">
                <CheckSquare size={18} className="text-[#dc2626]" />
                <h3 className="font-rajdhani text-lg font-bold uppercase tracking-widest">{editingTask ? "Edit Task" : "New Task"}</h3>
              </div>
              <button onClick={() => setTaskModalOpen(false)} className="text-[#888] hover:text-white transition-colors"><X size={20} /></button>
            </div>
            <div className="p-4 sm:p-7 space-y-5 max-h-[calc(100dvh-11rem)] sm:max-h-[min(75vh,calc(100dvh-11rem))] overflow-y-auto">
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Program *</label>
                <select
                  value={taskForm.programId}
                  onChange={e => setTaskField("programId", e.target.value)}
                  disabled={!!editingTask}
                  className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm appearance-none disabled:opacity-50"
                >
                  <option value="">Select program…</option>
                  {programs.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              {/* Member selector */}
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Assign to Member <span className="normal-case tracking-normal font-normal text-[#555]">— optional</span></label>
                <div className="relative">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#555] pointer-events-none" />
                  <input
                    value={memberSearch}
                    onChange={e => { setMemberSearch(e.target.value); if (taskForm.memberId) setTaskField("memberId", null); }}
                    placeholder={membersLoading ? "Loading members…" : "Search member by name or email…"}
                    className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 pl-9 pr-4 text-white outline-none focus:border-[#dc2626] text-sm"
                  />
                </div>
                {/* Resolved member chip */}
                {taskForm.memberId && (() => {
                  const sel = members.find((m: any) => m.id === taskForm.memberId);
                  const label = sel ? `${sel.firstName ?? ""} ${sel.lastName ?? ""}`.trim() || sel.email : (editingTask?.memberName ?? taskForm.memberId);
                  return (
                    <div className="mt-2 flex items-center gap-2 px-3 py-2 bg-[#dc2626]/10 border border-[#dc2626]/30 rounded-lg text-[#f0f0f0] text-sm">
                      <span className="flex-1 truncate">{label}</span>
                      <button type="button" onClick={() => { setTaskField("memberId", null); setMemberSearch(""); }} className="text-[#888] hover:text-white transition-colors shrink-0"><X size={14} /></button>
                    </div>
                  );
                })()}
                {/* Dropdown results */}
                {memberSearch && !taskForm.memberId && (
                  <div className="mt-1 bg-[#141414] border border-[#2a2a2a] rounded-lg overflow-hidden max-h-48 overflow-y-auto">
                    {membersLoading ? (
                      <div className="flex items-center justify-center py-4"><Loader2 size={16} className="animate-spin text-[#555]" /></div>
                    ) : members.length === 0 ? (
                      <p className="text-[#555] text-sm px-4 py-3">No members found</p>
                    ) : (
                      members.filter((m: any) => {
                        const q = memberSearch.toLowerCase();
                        return `${m.firstName ?? ""} ${m.lastName ?? ""} ${m.email ?? ""}`.toLowerCase().includes(q);
                      }).map((m: any) => (
                        <button key={m.id} type="button"
                          onClick={() => { setTaskField("memberId", m.id); setMemberSearch(""); }}
                          className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-[#1a1a1a] transition-colors text-left"
                        >
                          <div className="w-7 h-7 rounded-full bg-[#dc2626]/20 flex items-center justify-center text-[10px] font-bold text-[#dc2626] shrink-0">
                            {(m.firstName?.[0] ?? m.email?.[0] ?? "?").toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <p className="text-[13px] text-[#f0f0f0] truncate">{`${m.firstName ?? ""} ${m.lastName ?? ""}`.trim() || "—"}</p>
                            <p className="text-[11px] text-[#666] truncate">{m.email ?? ""}</p>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 items-end gap-4">
                <div>
                  <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Day Number *</label>
                  <input type="number" min={1} value={taskForm.dayNumber ?? ""} onChange={e => setTaskField("dayNumber", parseInt(e.target.value) || 1)} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm" />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Sort Order</label>
                  <input type="number" min={0} value={taskForm.sortOrder ?? 0} onChange={e => setTaskField("sortOrder", parseInt(e.target.value) || 0)} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm" />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Title *</label>
                <input value={taskForm.title ?? ""} onChange={e => setTaskField("title", e.target.value)} placeholder="Task title…" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm" />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Description</label>
                <textarea value={taskForm.description ?? ""} onChange={e => setTaskField("description", e.target.value)} rows={3} placeholder="What should members do…" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-4 py-3 text-white outline-none focus:border-[#dc2626] text-sm resize-none" />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Deliverables</label>
                <textarea value={taskForm.deliverables ?? ""} onChange={e => setTaskField("deliverables", e.target.value)} rows={2} placeholder="What to submit as proof…" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-4 py-3 text-white outline-none focus:border-[#dc2626] text-sm resize-none" />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Content URL</label>
                <input value={taskForm.contentUrl ?? ""} onChange={e => setTaskField("contentUrl", e.target.value)} placeholder="https://…" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm" />
              </div>
              <div className="grid grid-cols-2 items-end gap-4">
                <div>
                  <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Base Points</label>
                  <input type="number" min={0} value={taskForm.basePoints ?? 100} onChange={e => setTaskField("basePoints", parseInt(e.target.value) || 0)} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm" />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Bonus Points</label>
                  <input type="number" min={0} value={taskForm.bonusPoints ?? 0} onChange={e => setTaskField("bonusPoints", parseInt(e.target.value) || 0)} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm" />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Est. Minutes</label>
                  <input type="number" min={1} value={taskForm.estimatedMinutes ?? 15} onChange={e => setTaskField("estimatedMinutes", parseInt(e.target.value) || 15)} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm" />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">
                    Focus Timer (min)
                    <span className="ml-1 normal-case tracking-normal font-normal text-[#555]">— blank = use global</span>
                  </label>
                  <input
                    type="number" min={1} placeholder="e.g. 5"
                    value={taskForm.timerSeconds != null ? Math.round(taskForm.timerSeconds / 60) : ""}
                    onChange={e => {
                      const v = e.target.value;
                      setTaskField("timerSeconds", v === "" ? null : Math.max(1, parseInt(v) || 1) * 60);
                    }}
                    className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm placeholder-[#444]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Proof Type</label>
                <div className="flex flex-wrap gap-2">
                  {PROOF_TYPES.map(pt => (
                    <button key={pt} type="button" onClick={() => setTaskField("proofType", pt)}
                      className={cn("px-3 py-1.5 rounded-lg text-[11px] font-bold font-rajdhani uppercase tracking-wider border transition-all",
                        taskForm.proofType === pt ? "bg-[#dc2626]/10 border-[#dc2626] text-[#dc2626]" : "bg-[#1a1a1a] border-[#2a2a2a] text-[#888] hover:border-[#444] hover:text-white"
                      )}>{pt}</button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-3 p-4 bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl">
                <button type="button" onClick={() => setTaskField("isMilestone", !taskForm.isMilestone)}
                  className={cn("w-5 h-5 rounded border-2 flex items-center justify-center transition-all shrink-0", taskForm.isMilestone ? "bg-yellow-500 border-yellow-500" : "border-[#444]")}>
                  {taskForm.isMilestone && <Star size={11} className="text-black fill-black" />}
                </button>
                <div className="flex-1">
                  <p className="text-[12px] font-bold text-[#f0f0f0] font-rajdhani uppercase tracking-wider">Mark as Milestone</p>
                  {taskForm.isMilestone && (
                    <input value={taskForm.milestoneLabel ?? ""} onChange={e => setTaskField("milestoneLabel", e.target.value)} placeholder="Milestone label…" className="mt-2 w-full bg-[#141414] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                  )}
                </div>
              </div>
            </div>
            <div className="px-4 sm:px-7 py-4 sm:py-5 border-t border-[#2a2a2a] bg-[#1a1a1a] flex justify-end gap-3">
              <button onClick={() => setTaskModalOpen(false)} className="px-5 py-2 rounded-lg border border-[#333] text-[#888] hover:text-white hover:border-[#555] text-[13px] font-bold font-rajdhani uppercase tracking-wider transition-all">Cancel</button>
              <button onClick={handleTaskSubmit} disabled={isSavingTask} className="flex items-center gap-2 bg-[#dc2626] text-white px-6 py-2 rounded-lg font-rajdhani font-bold text-[13px] tracking-[1.5px] uppercase hover:bg-red-700 transition-all disabled:opacity-50">
                {isSavingTask && <Loader2 size={14} className="animate-spin" />}
                {editingTask ? "Save Changes" : "Create Task"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Inline Batch Task Modal ───────────────────────────────────────────────── */}
      {inlineModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-xl rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-4 sm:px-7 py-4 sm:py-5 border-b border-[#2a2a2a] flex justify-between items-center bg-[#1a1a1a]">
              <div className="flex items-center gap-3">
                <ListChecks size={18} className="text-[#dc2626]" />
                <h3 className="font-rajdhani text-lg font-bold uppercase tracking-widest">
                  {inlineModal.task ? "Edit Task" : `Add Task — Day ${inlineModal.dayNumber}`}
                </h3>
              </div>
              <button onClick={() => setInlineModal(null)} className="text-[#888] hover:text-white transition-colors"><X size={20} /></button>
            </div>
            <div className="p-4 sm:p-7 space-y-4 max-h-[calc(100dvh-11rem)] sm:max-h-[min(70vh,calc(100dvh-11rem))] overflow-y-auto">
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Title *</label>
                <input value={inlineForm.title} onChange={e => setInlineForm(f => ({ ...f, title: e.target.value }))} placeholder="Task title…" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm" />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Description</label>
                <textarea value={inlineForm.description} onChange={e => setInlineForm(f => ({ ...f, description: e.target.value }))} rows={2} placeholder="What should members do…" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-4 py-3 text-white outline-none focus:border-[#dc2626] text-sm resize-none" />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Deliverables</label>
                <textarea value={inlineForm.deliverables} onChange={e => setInlineForm(f => ({ ...f, deliverables: e.target.value }))} rows={2} placeholder="What to submit…" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-4 py-3 text-white outline-none focus:border-[#dc2626] text-sm resize-none" />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Content URL</label>
                <input value={inlineForm.contentUrl} onChange={e => setInlineForm(f => ({ ...f, contentUrl: e.target.value }))} placeholder="https://…" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm" />
              </div>
              <div className="grid grid-cols-2 items-end gap-4">
                <div>
                  <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Base Points</label>
                  <input type="number" min={0} value={inlineForm.basePoints} onChange={e => setInlineForm(f => ({ ...f, basePoints: parseInt(e.target.value) || 0 }))} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm" />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Est. Minutes</label>
                  <input type="number" min={1} value={inlineForm.estimatedMinutes} onChange={e => setInlineForm(f => ({ ...f, estimatedMinutes: parseInt(e.target.value) || 15 }))} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm" />
                </div>
                <div className="col-span-2">
                  <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">
                    Focus Timer (min)
                    <span className="ml-1 normal-case tracking-normal font-normal text-[#555]">— blank = use global setting</span>
                  </label>
                  <input
                    type="number" min={1} placeholder="e.g. 5"
                    value={inlineForm.timerSeconds != null ? Math.round(inlineForm.timerSeconds / 60) : ""}
                    onChange={e => {
                      const v = e.target.value;
                      setInlineForm(f => ({ ...f, timerSeconds: v === "" ? null : Math.max(1, parseInt(v) || 1) * 60 }));
                    }}
                    className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm placeholder-[#444]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Proof Type</label>
                <div className="flex flex-wrap gap-2">
                  {PROOF_TYPES.map(pt => (
                    <button key={pt} type="button" onClick={() => setInlineForm(f => ({ ...f, proofType: pt }))}
                      className={cn("px-3 py-1.5 rounded-lg text-[11px] font-bold font-rajdhani uppercase tracking-wider border transition-all",
                        inlineForm.proofType === pt ? "bg-[#dc2626]/10 border-[#dc2626] text-[#dc2626]" : "bg-[#1a1a1a] border-[#2a2a2a] text-[#888] hover:border-[#444] hover:text-white"
                      )}>{pt}</button>
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-3 p-3 bg-[#1a1a1a] border border-[#2a2a2a] rounded-xl">
                <button type="button" onClick={() => setInlineForm(f => ({ ...f, isMilestone: !f.isMilestone }))}
                  className={cn("w-5 h-5 rounded border-2 flex items-center justify-center transition-all shrink-0", inlineForm.isMilestone ? "bg-yellow-500 border-yellow-500" : "border-[#444]")}>
                  {inlineForm.isMilestone && <Star size={11} className="text-black fill-black" />}
                </button>
                <div className="flex-1">
                  <p className="text-[12px] font-bold text-[#f0f0f0] font-rajdhani uppercase tracking-wider">Milestone</p>
                  {inlineForm.isMilestone && (
                    <input value={inlineForm.milestoneLabel} onChange={e => setInlineForm(f => ({ ...f, milestoneLabel: e.target.value }))} placeholder="Label…"
                      className="mt-2 w-full bg-[#141414] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                  )}
                </div>
                {inlineForm.isMilestone && (
                  <div className="shrink-0">
                    <label className="block text-[10px] font-bold text-[#666] uppercase tracking-widest mb-1 font-rajdhani">Bonus Pts</label>
                    <input type="number" min={0} value={inlineForm.bonusPoints} onChange={e => setInlineForm(f => ({ ...f, bonusPoints: parseInt(e.target.value) || 0 }))}
                      className="w-24 bg-[#141414] border border-[#2a2a2a] rounded-lg h-9 px-3 text-white outline-none focus:border-[#dc2626] text-sm" />
                  </div>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button type="button" onClick={() => setInlineForm(f => ({ ...f, isRequired: !f.isRequired }))}
                  className={cn("flex items-center gap-2 p-3 rounded-xl border transition-all",
                    inlineForm.isRequired ? "bg-[#dc2626]/10 border-[#dc2626]" : "bg-[#1a1a1a] border-[#2a2a2a]"
                  )}>
                  <span className={cn("w-5 h-5 rounded border-2 flex items-center justify-center shrink-0", inlineForm.isRequired ? "bg-[#dc2626] border-[#dc2626]" : "border-[#444]")}>
                    {inlineForm.isRequired && <Check size={11} className="text-white" />}
                  </span>
                  <span className="text-[12px] font-bold font-rajdhani uppercase tracking-wider text-[#f0f0f0]">Required</span>
                </button>
                <button type="button" onClick={() => setInlineForm(f => ({ ...f, isActive: !f.isActive }))}
                  className={cn("flex items-center gap-2 p-3 rounded-xl border transition-all",
                    inlineForm.isActive ? "bg-green-500/10 border-green-600" : "bg-[#1a1a1a] border-[#2a2a2a]"
                  )}>
                  <span className={cn("w-5 h-5 rounded border-2 flex items-center justify-center shrink-0", inlineForm.isActive ? "bg-green-600 border-green-600" : "border-[#444]")}>
                    {inlineForm.isActive && <Check size={11} className="text-white" />}
                  </span>
                  <span className="text-[12px] font-bold font-rajdhani uppercase tracking-wider text-[#f0f0f0]">Active</span>
                </button>
              </div>
            </div>
            <div className="px-4 sm:px-7 py-4 sm:py-5 border-t border-[#2a2a2a] bg-[#1a1a1a] flex justify-end gap-3">
              <button onClick={() => setInlineModal(null)} className="px-5 py-2 rounded-lg border border-[#333] text-[#888] hover:text-white hover:border-[#555] text-[13px] font-bold font-rajdhani uppercase tracking-wider transition-all">Cancel</button>
              <button onClick={handleInlineTaskSubmit} disabled={isSavingInline} className="flex items-center gap-2 bg-[#dc2626] text-white px-6 py-2 rounded-lg font-rajdhani font-bold text-[13px] tracking-[1.5px] uppercase hover:bg-red-700 transition-all disabled:opacity-50">
                {isSavingInline && <Loader2 size={14} className="animate-spin" />}
                {inlineModal.task ? "Save Changes" : "Add Task"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Program Create / Edit Modal ──────────────────────────────────────────── */}
      {programModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[200] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl">
            <div className="px-4 sm:px-7 py-4 sm:py-5 border-b border-[#2a2a2a] flex justify-between items-center bg-[#1a1a1a]">
              <div className="flex items-center gap-3">
                <BookOpen size={18} className="text-[#dc2626]" />
                <h3 className="font-rajdhani text-lg font-bold uppercase tracking-widest">{editingProgram ? "Edit Program" : "New Program"}</h3>
              </div>
              <button onClick={() => setProgramModalOpen(false)} className="text-[#888] hover:text-white transition-colors"><X size={20} /></button>
            </div>
            <div className="p-4 sm:p-7 space-y-5 max-h-[calc(100dvh-11rem)] overflow-y-auto">
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Program Name *</label>
                <input value={programForm.name} onChange={e => setProgramField("name", e.target.value)} placeholder="e.g. 90-Day Business Challenge" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm" />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Description</label>
                <textarea value={programForm.description} onChange={e => setProgramField("description", e.target.value)} rows={3} placeholder="What is this program about…" className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg px-4 py-3 text-white outline-none focus:border-[#dc2626] text-sm resize-none" />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Duration (days)</label>
                <input type="number" min={1} max={365} value={programForm.durationDays} onChange={e => setProgramField("durationDays", parseInt(e.target.value) || 90)} className="w-full bg-[#1a1a1a] border border-[#2a2a2a] rounded-lg h-11 px-4 text-white outline-none focus:border-[#dc2626] text-sm" />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-[#888] uppercase tracking-widest mb-2 font-rajdhani">Course Modules Included</label>
                <div className="flex flex-wrap gap-x-5 gap-y-2 mt-1">
                  {(['Product', 'Service', 'Coach'] as const).map(mod => (
                    <label key={mod} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={(programForm.allowedModules ?? []).includes(mod)}
                        onChange={e => {
                          const next = e.target.checked
                            ? [...(programForm.allowedModules ?? []), mod]
                            : (programForm.allowedModules ?? []).filter((m: string) => m !== mod);
                          setProgramField("allowedModules", next);
                        }}
                        className="accent-[#dc2626] w-4 h-4 cursor-pointer"
                      />
                      <span className="text-[13px] text-[#e0e0e0]">{mod}</span>
                    </label>
                  ))}
                </div>
                <p className="text-[11px] text-[#555] mt-1.5">Leave all unchecked to include all modules.</p>
              </div>
            </div>
            <div className="px-4 sm:px-7 py-4 sm:py-5 border-t border-[#2a2a2a] bg-[#1a1a1a] flex justify-end gap-3">
              <button onClick={() => setProgramModalOpen(false)} className="px-5 py-2 rounded-lg border border-[#333] text-[#888] hover:text-white hover:border-[#555] text-[13px] font-bold font-rajdhani uppercase tracking-wider transition-all">Cancel</button>
              <button onClick={handleProgramSubmit} disabled={isSavingProgram} className="flex items-center gap-2 bg-[#dc2626] text-white px-6 py-2 rounded-lg font-rajdhani font-bold text-[13px] tracking-[1.5px] uppercase hover:bg-red-700 transition-all disabled:opacity-50">
                {isSavingProgram && <Loader2 size={14} className="animate-spin" />}
                {editingProgram ? "Save Changes" : "Create Program"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Task Delete Confirm ───────────────────────────────────────────────────── */}
      {deletingTaskId && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[300] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] rounded-2xl p-8 max-w-sm w-full text-center space-y-4 shadow-2xl">
            <Trash2 size={32} className="text-red-500 mx-auto" />
            <h3 className="font-rajdhani text-lg font-bold uppercase tracking-widest">Delete Task?</h3>
            <p className="text-[13px] text-[#888]">This will remove all member submissions for this task. Cannot be undone.</p>
            <div className="flex gap-3">
              <button onClick={() => setDeletingTaskId(null)} className="flex-1 py-2.5 rounded-lg border border-[#333] text-[#888] hover:text-white text-[13px] font-bold font-rajdhani uppercase tracking-wider transition-all">Cancel</button>
              <button onClick={() => handleTaskDelete(deletingTaskId)} disabled={deleteTask.isPending} className="flex-1 py-2.5 rounded-lg bg-red-600 text-white text-[13px] font-bold font-rajdhani uppercase tracking-wider hover:bg-red-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2">
                {deleteTask.isPending && <Loader2 size={13} className="animate-spin" />}
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {archiveOpen && (
        <ArchiveTasksDialog
          tasks={selectedTasks}
          restore={showArchived}
          pending={archiveTasks.isPending || restoreTasks.isPending}
          onClose={() => setArchiveOpen(false)}
          onConfirm={handleArchiveChange}
        />
      )}

      {/* ── Inline Task Delete Confirm ────────────────────────────────────────────── */}
      {deletingInlineTask && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[300] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] rounded-2xl p-8 max-w-sm w-full text-center space-y-4 shadow-2xl">
            <Trash2 size={32} className="text-red-500 mx-auto" />
            <h3 className="font-rajdhani text-lg font-bold uppercase tracking-widest">Delete Task?</h3>
            <p className="text-[13px] text-[#888]">If members have already submitted this task, it will be deactivated instead of deleted so their history stays intact.</p>
            <div className="flex gap-3">
              <button onClick={() => setDeletingInlineTask(null)} className="flex-1 py-2.5 rounded-lg border border-[#333] text-[#888] hover:text-white text-[13px] font-bold font-rajdhani uppercase tracking-wider transition-all">Cancel</button>
              <button onClick={handleInlineTaskDelete} disabled={deleteInlineTask.isPending} className="flex-1 py-2.5 rounded-lg bg-red-600 text-white text-[13px] font-bold font-rajdhani uppercase tracking-wider hover:bg-red-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2">
                {deleteInlineTask.isPending && <Loader2 size={13} className="animate-spin" />}
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Program Delete Confirm ────────────────────────────────────────────────── */}
      {deletingProgramId && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[300] flex items-center justify-center p-4">
          <div className="bg-[#141414] border border-[#2a2a2a] rounded-2xl p-8 max-w-sm w-full text-center space-y-4 shadow-2xl">
            <Trash2 size={32} className="text-red-500 mx-auto" />
            <h3 className="font-rajdhani text-lg font-bold uppercase tracking-widest">Delete Program?</h3>
            <p className="text-[13px] text-[#888]">All tasks in this program will also be deleted. Cannot be undone.</p>
            <div className="flex gap-3">
              <button onClick={() => setDeletingProgramId(null)} className="flex-1 py-2.5 rounded-lg border border-[#333] text-[#888] hover:text-white text-[13px] font-bold font-rajdhani uppercase tracking-wider transition-all">Cancel</button>
              <button onClick={() => handleProgramDelete(deletingProgramId)} disabled={deleteProgram.isPending} className="flex-1 py-2.5 rounded-lg bg-red-600 text-white text-[13px] font-bold font-rajdhani uppercase tracking-wider hover:bg-red-700 transition-all disabled:opacity-50 flex items-center justify-center gap-2">
                {deleteProgram.isPending && <Loader2 size={13} className="animate-spin" />}
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
