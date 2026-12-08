"use client";

import { useMemo, useState } from "react";
import { AppShell } from "@astryxdesign/core/AppShell";
import { Avatar } from "@astryxdesign/core/Avatar";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { BottomSheet } from "@astryxdesign/core/BottomSheet";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import {
  ChatComposer,
  ChatLayout,
  ChatMessage,
  ChatMessageBubble,
  ChatMessageList,
  ChatMessageMetadata,
} from "@astryxdesign/core/Chat";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Divider } from "@astryxdesign/core/Divider";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { Heading } from "@astryxdesign/core/Heading";
import { useMediaQuery } from "@astryxdesign/core/hooks";
import {
  HStack,
  Layout,
  LayoutContent,
  LayoutHeader,
  LayoutPanel,
  StackItem,
  VStack,
} from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Section } from "@astryxdesign/core/Section";
import { Selector } from "@astryxdesign/core/Selector";
import {
  SideNav,
  SideNavHeading,
  SideNavItem,
  SideNavSection,
} from "@astryxdesign/core/SideNav";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Table, pixel, proportional } from "@astryxdesign/core/Table";
import type { TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Theme } from "@astryxdesign/core/theme";
import { useToast } from "@astryxdesign/core/Toast";
import { Token } from "@astryxdesign/core/Token";
import { conteudoMartechTheme, useThemeMode } from "@/app/providers";
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  createInitialPrototypeState,
  type ClientAccount,
  type PrototypeState,
  type PrototypeTask,
  type Severity,
  type TaskPriority,
  type TaskStatus,
} from "./data";

type NavView = "tasks" | "alerts" | "director";

interface DirectorRow extends Record<string, unknown> {
  id: string;
  name: string;
  channel: string;
  campaignState: string;
  cpaLive: string;
  health: Severity;
  openCount: number;
  escalatedCode: string | null;
  slaRemaining: string;
}

const HEALTH_DOT_VARIANT: Record<Severity, "error" | "warning" | "success"> = {
  critical: "error",
  warning: "warning",
  ok: "success",
};

const STATUS_DOT_VARIANT: Record<TaskStatus, "accent" | "neutral" | "warning" | "success"> = {
  in_progress: "accent",
  todo: "neutral",
  review: "warning",
  done: "success",
};

const PRIORITY_DOT_VARIANT: Record<TaskPriority, "error" | "warning" | "accent" | "neutral"> = {
  urgent: "error",
  high: "warning",
  normal: "accent",
  low: "neutral",
};

function priorityLabel(priority: TaskPriority): string {
  return TASK_PRIORITIES.find((item) => item.id === priority)?.label ?? "Normal";
}

function statusLabel(status: TaskStatus): string {
  return TASK_STATUSES.find((item) => item.id === status)?.label ?? "A fazer";
}

function nowClock(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function computeClientHealth(tasks: PrototypeTask[], clientId: string): Severity {
  const openAlerts = tasks.filter((t) => t.clientId === clientId && t.status !== "done" && t.agentAlert);
  if (openAlerts.some((t) => t.agentAlert?.severity === "critical")) return "critical";
  if (openAlerts.some((t) => t.agentAlert?.severity === "warning")) return "warning";
  return "ok";
}

export function InoutAstryxPrototype() {
  const { mode, toggleMode } = useThemeMode();
  const showToast = useToast();
  const isCompactViewport = useMediaQuery("(max-width: 1023px)");

  const [state, setState] = useState<PrototypeState>(() => createInitialPrototypeState());
  const [navView, setNavView] = useState<NavView>("tasks");
  const [selectedClientId, setSelectedClientId] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  const [subtaskDrafts, setSubtaskDrafts] = useState<Record<string, string>>({});

  // Quick-create task state
  const [newTaskTitle, setNewTaskTitle] = useState<string>("");
  const [newTaskClientId, setNewTaskClientId] = useState<string>("c1");
  const [newTaskPriority, setNewTaskPriority] = useState<TaskPriority>("normal");

  // Companion chat + mobile bottom sheet state
  const [chatDraft, setChatDraft] = useState<string>("");
  const [isCompanionSheetOpen, setIsCompanionSheetOpen] = useState<boolean>(false);

  const clientMap = useMemo(() => {
    const map = new Map<string, ClientAccount>();
    for (const c of state.clients) map.set(c.id, c);
    return map;
  }, [state.clients]);

  const activeAlerts = useMemo(
    () => state.tasks.filter((t) => t.status !== "done" && t.agentAlert !== null),
    [state.tasks],
  );

  const openTaskCount = useMemo(
    () => state.tasks.filter((t) => t.status !== "done").length,
    [state.tasks],
  );

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return state.tasks.filter((t) => {
      if (selectedClientId !== "all" && t.clientId !== selectedClientId) return false;
      if (navView === "alerts" && (t.status === "done" || !t.agentAlert)) return false;
      if (q) {
        const clientName = clientMap.get(t.clientId)?.name ?? "";
        const hay = `${t.code} ${t.title} ${clientName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [state.tasks, selectedClientId, navView, searchQuery, clientMap]);

  const currentClient = selectedClientId === "all" ? null : clientMap.get(selectedClientId) ?? null;

  const clientOptions = useMemo(
    () => state.clients.map((c) => ({ value: c.id, label: c.name })),
    [state.clients],
  );

  const statusOptions = useMemo(
    () => TASK_STATUSES.map((s) => ({ value: s.id, label: s.label })),
    [],
  );

  const priorityOptions = useMemo(
    () => TASK_PRIORITIES.map((p) => ({ value: p.id, label: p.label })),
    [],
  );

  const directorRows: DirectorRow[] = useMemo(
    () =>
      state.clients.map((c) => {
        const openCount = state.tasks.filter((t) => t.clientId === c.id && t.status !== "done").length;
        const escalatedTask = state.tasks.find(
          (t) => t.clientId === c.id && t.status !== "done" && t.agentAlert?.escalated,
        );
        return {
          id: c.id,
          name: c.name,
          channel: c.channel,
          campaignState: c.campaignState,
          cpaLive: c.cpaLive,
          health: c.health,
          openCount,
          escalatedCode: escalatedTask?.code ?? null,
          slaRemaining: c.slaRemaining,
        };
      }),
    [state.clients, state.tasks],
  );

  const directorColumns: TableColumn<DirectorRow>[] = useMemo(
    () => [
      {
        key: "name",
        header: "Cliente",
        width: proportional(1.4, { minWidth: 140 }),
        renderCell: (row) => (
          <HStack gap={2} vAlign="center">
            <StatusDot variant={HEALTH_DOT_VARIANT[row.health]} label={row.campaignState} />
            <Text weight="semibold">{row.name}</Text>
          </HStack>
        ),
      },
      {
        key: "campaignState",
        header: "Mídia no ar",
        width: proportional(1.6, { minWidth: 160 }),
        renderCell: (row) => (
          <Text type="supporting" color="secondary">
            {row.channel} · {row.campaignState}
          </Text>
        ),
      },
      {
        key: "cpaLive",
        header: "CPA ao vivo",
        width: proportional(1.2, { minWidth: 130 }),
        renderCell: (row) => <Text hasTabularNumbers>{row.cpaLive}</Text>,
      },
      {
        key: "openCount",
        header: "Abertas",
        width: pixel(84),
        align: "center",
        renderCell: (row) => <Text hasTabularNumbers>{String(row.openCount)}</Text>,
      },
      {
        key: "slaRemaining",
        header: "SLA",
        width: proportional(1, { minWidth: 120 }),
        renderCell: (row) =>
          row.escalatedCode ? (
            <Badge variant="error" label={`Escalonado (${row.escalatedCode})`} />
          ) : (
            <Text type="supporting" color="secondary">
              {row.slaRemaining}
            </Text>
          ),
      },
    ],
    [],
  );

  function handleReset() {
    setState(createInitialPrototypeState());
    setNavView("tasks");
    setSelectedClientId("all");
    setSearchQuery("");
    setExpandedTaskId(null);
    setSubtaskDrafts({});
    setNewTaskTitle("");
    setChatDraft("");
    showToast({ body: "Estado do protótipo reiniciado." });
  }

  function handleCreateTask() {
    const title = newTaskTitle.trim();
    if (!title) return;
    const targetClientId = selectedClientId === "all" ? newTaskClientId : selectedClientId;
    const targetClient = clientMap.get(targetClientId);
    const code = `IN-${122 + state.tasks.length}`;
    const newTask: PrototypeTask = {
      id: `t-${Date.now()}`,
      code,
      clientId: targetClientId,
      title,
      description:
        "Tarefa criada no protótipo — o agente pessoal passa a cruzar automaticamente com a conta conectada.",
      status: "todo",
      priority: newTaskPriority,
      assignee: { initials: "LM", name: "Lucas M." },
      due: "Hoje",
      subtasks: [],
      agentAlert: null,
    };
    setState((prev) => ({
      ...prev,
      tasks: [newTask, ...prev.tasks],
      activityLog: [
        { id: `al-${Date.now()}`, time: nowClock(), text: `Tarefa criada: ${code} (${title}).` },
        ...prev.activityLog,
      ],
    }));
    setNewTaskTitle("");
    showToast({ body: `Tarefa ${code} criada em ${targetClient?.name ?? "Inout"}.` });
  }

  function handleSetTaskStatus(taskId: string, status: TaskStatus) {
    const target = state.tasks.find((t) => t.id === taskId);
    if (!target) return;
    setState((prev) => {
      const tasks = prev.tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              status,
              agentAlert: t.agentAlert
                ? { ...t.agentAlert, escalated: status === "done" ? false : t.agentAlert.escalated }
                : null,
            }
          : t,
      );
      return {
        ...prev,
        tasks,
        clients: prev.clients.map((c) => ({
          ...c,
          health: computeClientHealth(tasks, c.id),
          slaRemaining:
            computeClientHealth(tasks, c.id) === "ok" ? "Dentro do SLA" : c.slaRemaining,
        })),
        activityLog: [
          {
            id: `al-${Date.now()}`,
            time: nowClock(),
            text: `${target.code} movida para "${statusLabel(status)}".`,
          },
          ...prev.activityLog,
        ],
      };
    });
    showToast({ body: `${target.code} → ${statusLabel(status)}` });
  }

  function handleSetTaskPriority(taskId: string, priority: TaskPriority) {
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => (t.id === taskId ? { ...t, priority } : t)),
    }));
  }

  function handleToggleSubtask(taskId: string, subId: string) {
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              subtasks: t.subtasks.map((s) => (s.id === subId ? { ...s, done: !s.done } : s)),
            }
          : t,
      ),
    }));
  }

  function handleAddSubtask(taskId: string) {
    const label = (subtaskDrafts[taskId] ?? "").trim();
    if (!label) return;
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId
          ? { ...t, subtasks: [...t.subtasks, { id: `m-${Date.now()}`, label, done: false }] }
          : t,
      ),
    }));
    setSubtaskDrafts((prev) => ({ ...prev, [taskId]: "" }));
    showToast({ body: "Subtarefa adicionada." });
  }

  function handleApplySuggestedSubtasks(taskId: string) {
    const target = state.tasks.find((t) => t.id === taskId);
    if (!target || !target.agentAlert) return;
    const pending = target.agentAlert.suggestedSubtasks.filter((s) => !s.applied);
    if (pending.length === 0) return;
    const client = clientMap.get(target.clientId);
    const time = nowClock();

    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId && t.agentAlert
          ? {
              ...t,
              agentAlert: {
                ...t.agentAlert,
                suggestedSubtasks: t.agentAlert.suggestedSubtasks.map((s) => ({
                  ...s,
                  applied: true,
                })),
              },
              subtasks: [
                ...t.subtasks,
                ...pending.map((s) => ({
                  id: `ag-${s.id}`,
                  label: s.label,
                  done: false,
                  fromAgent: true,
                })),
              ],
            }
          : t,
      ),
      companionMessages: [
        ...prev.companionMessages,
        {
          id: `cm-${Date.now()}`,
          sender: "assistant",
          time,
          text: `Pronto! Adicionei ${pending.length} subtarefa(s) de correção em ${target.code} (${client?.name ?? ""}).`,
        },
      ],
      activityLog: [
        {
          id: `al-${Date.now()}`,
          time,
          text: `${pending.length} subtarefa(s) do agente inserida(s) em ${target.code}.`,
        },
        ...prev.activityLog,
      ],
    }));
    showToast({ body: `${pending.length} subtarefa(s) criada(s) em ${target.code}.` });
  }

  function handleNotify(taskId: string, channel: "WhatsApp" | "Slack") {
    const target = state.tasks.find((t) => t.id === taskId);
    if (!target || !target.agentAlert) return;
    const client = clientMap.get(target.clientId);
    const time = nowClock();

    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId && t.agentAlert
          ? { ...t, agentAlert: { ...t.agentAlert, notified: `App + ${channel} (${time})` } }
          : t,
      ),
      companionMessages: [
        ...prev.companionMessages,
        {
          id: `cm-${Date.now()}`,
          sender: "assistant",
          time,
          text: `Alerta de ${target.code} (${client?.name ?? ""}) reenviado no ${channel}.`,
        },
      ],
    }));
    showToast({ body: `Aviso enviado no ${channel} (${target.code}).` });
  }

  function handleToggleEscalate(taskId: string) {
    const target = state.tasks.find((t) => t.id === taskId);
    if (!target || !target.agentAlert) return;
    const nextEsc = !target.agentAlert.escalated;
    const client = clientMap.get(target.clientId);
    const time = nowClock();

    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId && t.agentAlert
          ? { ...t, agentAlert: { ...t.agentAlert, escalated: nextEsc } }
          : t,
      ),
      companionMessages: [
        ...prev.companionMessages,
        {
          id: `cm-${Date.now()}`,
          sender: "assistant",
          time,
          text: nextEsc
            ? `Escalonado para a diretoria: ${target.code} (${client?.name ?? ""}) com snapshot de ${client?.cpaLive ?? ""}.`
            : `Escalonamento de ${target.code} encerrado.`,
        },
      ],
    }));
    showToast({
      body: nextEsc
        ? `${target.code} escalonada para a diretoria.`
        : `Escalonamento de ${target.code} cancelado.`,
    });
  }

  function handleSendChat(rawText: string) {
    const text = rawText.trim();
    if (!text) return;
    const time = nowClock();
    const low = text.toLowerCase();

    let reply = `Você tem ${openTaskCount} tarefa(s) em aberto e ${activeAlerts.length} alerta(s) preventivo(s) ativos nas contas conectadas.`;
    if (low.includes("priorizar") || low.includes("dia")) {
      reply =
        "Ordem recomendada agora: 1) Clínica Aurora (IN-104, CPA +48% — estanca R$ 580/dia), 2) Café Brasa (IN-108, saldo zera às 17h), 3) Studio Nômade (IN-112, remarketing pausado no ar).";
    } else if (low.includes("mensagem") || low.includes("cliente")) {
      reply =
        'Rascunho p/ WhatsApp (Clínica Aurora): "Oi time! Nosso monitoramento identificou saturação nos criativos atuais hoje de manhã. Já estamos pausando o conjunto acima da meta e subindo os vídeos novos da pasta Q4."';
    } else if (low.includes("diretoria") || low.includes("resumo")) {
      const crit = activeAlerts.filter((t) => t.agentAlert?.severity === "critical").length;
      const warn = activeAlerts.filter((t) => t.agentAlert?.severity === "warning").length;
      const doneCount = state.tasks.filter((t) => t.status === "done").length;
      reply = `Resumo executivo pronto: 4 contas monitoradas · ${crit} crítica(s), ${warn} em alerta · ${doneCount} tarefa(s) concluída(s) hoje.`;
    }

    setState((prev) => ({
      ...prev,
      companionMessages: [
        ...prev.companionMessages,
        { id: `u-${Date.now()}`, sender: "user", time, text },
        { id: `a-${Date.now() + 1}`, sender: "assistant", time, text: reply },
      ],
    }));
    setChatDraft("");
  }

  const headerTitle =
    navView === "director"
      ? "Resumo Executivo · Diretoria"
      : navView === "alerts"
        ? "Alertas Preventivos do Agente"
        : currentClient
          ? currentClient.name
          : "Minhas Tarefas";

  const headerSubtitle =
    navView === "director"
      ? "Consolidado automático diário e semanal por cliente"
      : currentClient
        ? `${currentClient.channel} · ${currentClient.campaignState} · ${currentClient.cpaLive}`
        : `${openTaskCount} abertas · ${activeAlerts.length} alerta(s) em mídia paga`;

  const companionContent = (
    <VStack height="100%" gap={0}>
      <Section paddingInline={5} paddingBlock={4} dividers={["bottom"]}>
        <HStack hAlign="between" vAlign="center" gap={3}>
          <VStack gap={0.5}>
            <Heading level={3}>Seu Agente Pessoal</Heading>
            <Text type="supporting" color="secondary">
              Vigiando Meta Ads + Google Ads
            </Text>
          </VStack>
          <HStack gap={1.5} vAlign="center">
            <Badge variant="purple" label="Agente IA" />
            <StatusDot variant="success" label="Agente online" isPulsing />
            <Text type="supporting" weight="medium">
              Online
            </Text>
          </HStack>
        </HStack>
      </Section>

      <VStack
        paddingInline={5}
        paddingBlock={3}
        gap={3}
        isScrollable
        style={{ maxHeight: "39%", flexShrink: 0 }}
      >
        {activeAlerts.length === 0 ? (
          <Banner
            status="success"
            title="Tudo em dia no ar"
            description="Nenhuma divergência entre suas tarefas e as campanhas."
            collapsible={false}
          />
        ) : (
          activeAlerts.map((t) => {
            const client = clientMap.get(t.clientId);
            const alert = t.agentAlert;
            if (!alert) return null;
            const pendingCount = alert.suggestedSubtasks.filter((s) => !s.applied).length;
            return (
              <Banner
                key={t.id}
                status={alert.severity === "critical" ? "error" : "warning"}
                title={`${client?.name ?? ""} · ${t.code}`}
                description={`${alert.headline} · ${client?.slaRemaining ?? ""}`}
                collapsible={{ defaultIsOpen: alert.severity === "critical" }}
              >
                <VStack gap={3}>
                  <Text type="supporting" color="secondary">
                    {alert.diagnosis}
                  </Text>
                  <HStack gap={2} wrap="wrap" vAlign="center">
                    {pendingCount > 0 ? (
                      <Button
                        size="sm"
                        variant="primary"
                        label={`+ ${pendingCount} subtarefa(s)`}
                        onClick={() => handleApplySuggestedSubtasks(t.id)}
                      />
                    ) : (
                      <Badge variant="success" label="Subtarefas na lista" />
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      label="WhatsApp"
                      onClick={() => handleNotify(t.id, "WhatsApp")}
                    />
                    <Button
                      size="sm"
                      variant={alert.escalated ? "secondary" : "destructive"}
                      label={alert.escalated ? "Desescalar" : "Escalar"}
                      onClick={() => handleToggleEscalate(t.id)}
                    />
                  </HStack>
                </VStack>
              </Banner>
            );
          })
        )}
      </VStack>

      <Section paddingInline={5} paddingBlock={0} variant="transparent">
        <Divider label="Conversar com o agente" />
      </Section>

      <HStack paddingInline={5} paddingBlock={2} gap={2} wrap="wrap">
        <Token
          size="sm"
          color="purple"
          label="Priorizar dia"
          onClick={() => handleSendChat("Priorizar meu dia agora")}
        />
        <Token
          size="sm"
          color="purple"
          label="Msg p/ cliente"
          onClick={() => handleSendChat("Gerar mensagem para o cliente")}
        />
        <Token
          size="sm"
          color="purple"
          label="Resumo diretoria"
          onClick={() => handleSendChat("Gerar resumo da diretoria")}
        />
      </HStack>

      <StackItem
        size="fill"
        style={{
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        <ChatLayout
          density="compact"
          scrollButton={null}
          composer={
            <ChatComposer
              density="compact"
              elevation="none"
              placeholder="Perguntar ao seu agente..."
              value={chatDraft}
              onChange={setChatDraft}
              onSubmit={handleSendChat}
            />
          }
        >
          <ChatMessageList density="compact" align="top" gap={2}>
            {state.companionMessages.map((msg) => (
              <ChatMessage
                key={msg.id}
                sender={msg.sender}
                avatar={
                  msg.sender === "assistant" ? <Avatar name="Inout IA" size="sm" /> : undefined
                }
              >
                <ChatMessageBubble
                  metadata={<ChatMessageMetadata timestamp={msg.time} />}
                >
                  {msg.text}
                </ChatMessageBubble>
              </ChatMessage>
            ))}
          </ChatMessageList>
        </ChatLayout>
      </StackItem>
    </VStack>
  );

  const sideNav = (
    <Theme theme={conteudoMartechTheme} mode="dark">
    <SideNav
      header={
        <SideNavHeading
          heading="Inout"
          headerEndContent={
            <Button
              size="sm"
              variant="ghost"
              label={mode === "light" ? "Escuro" : "Claro"}
              onClick={toggleMode}
            />
          }
        />
      }
      topContent={
        <HStack hAlign="between" vAlign="center" gap={2} paddingInline={2} paddingBlock={1}>
          <Text type="supporting" color="secondary">
            Agência · Mídia Paga
          </Text>
          <Badge variant="purple" label="PROTÓTIPO" />
        </HStack>
      }
      footer={
        <HStack hAlign="between" vAlign="center" gap={2} paddingInline={2} paddingBlock={1}>
          <HStack gap={2} vAlign="center">
            <Avatar name="Lucas M." size="sm" />
            <VStack gap={0}>
              <Text type="label" weight="semibold">
                Lucas M.
              </Text>
              <Text type="supporting" color="secondary">
                Tráfego pago
              </Text>
            </VStack>
          </HStack>
          <Button size="sm" variant="ghost" label="Reiniciar" onClick={handleReset} />
        </HStack>
      }
    >
      <SideNavSection title="Operação">
        <SideNavItem
          label="Minhas Tarefas"
          icon="check"
          isSelected={navView === "tasks" && selectedClientId === "all"}
          endContent={<Badge label={String(openTaskCount)} />}
          onClick={() => {
            setNavView("tasks");
            setSelectedClientId("all");
          }}
        />
        <SideNavItem
          label="Alertas do Agente"
          icon="warning"
          isSelected={navView === "alerts"}
          endContent={
            <Badge
              variant={activeAlerts.length > 0 ? "error" : "neutral"}
              label={String(activeAlerts.length)}
            />
          }
          onClick={() => {
            setNavView("alerts");
            setSelectedClientId("all");
          }}
        />
        <SideNavItem
          label="Resumo Diretoria"
          icon="info"
          isSelected={navView === "director"}
          onClick={() => setNavView("director")}
        />
      </SideNavSection>

      <SideNavSection title="Clientes (Espaços)">
        {state.clients.map((c) => {
          const clientOpen = state.tasks.filter(
            (t) => t.clientId === c.id && t.status !== "done",
          ).length;
          return (
            <SideNavItem
              key={c.id}
              label={c.name}
              icon={<StatusDot variant={HEALTH_DOT_VARIANT[c.health]} label={c.campaignState} />}
              isSelected={navView === "tasks" && selectedClientId === c.id}
              endContent={<Badge label={String(clientOpen)} />}
              onClick={() => {
                setNavView("tasks");
                setSelectedClientId(c.id);
              }}
            />
          );
        })}
      </SideNavSection>
    </SideNav>
    </Theme>
  );

  return (
    <AppShell
      height="fill"
      variant="elevated"
      sideNav={sideNav}
      mobileNav={{ breakpoint: "md" }}
    >
      <Layout
        height="fill"
        header={
          <LayoutHeader hasDivider padding={6} paddingBlockEnd={5}>
            <HStack hAlign="between" vAlign="center" gap={3} wrap="wrap" width="100%">
              <VStack gap={0.5}>
                <Heading level={2}>{headerTitle}</Heading>
                <Text type="supporting" color="secondary">
                  {headerSubtitle}
                </Text>
              </VStack>
              <HStack gap={2} vAlign="center">
                {navView !== "director" && (
                  <TextInput
                    label="Buscar tarefa"
                    isLabelHidden
                    type="search"
                    size="md"
                    startIcon="search"
                    placeholder="Buscar tarefa..."
                    hasClear
                    width={240}
                    value={searchQuery}
                    onChange={setSearchQuery}
                  />
                )}
                {isCompactViewport && (
                  <Button
                    size="sm"
                    variant="primary"
                    label={`Agente (${activeAlerts.length})`}
                    onClick={() => setIsCompanionSheetOpen(true)}
                  />
                )}
              </HStack>
            </HStack>
          </LayoutHeader>
        }
        content={
          <LayoutContent padding={6} isScrollable>
            {navView === "director" ? (
              <VStack gap={5} paddingBlockEnd={6}>
                <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                  <Text type="body" color="secondary">
                    Consolidado por cliente · riscos, entregas em aberto e SLAs monitorados pelo agente.
                  </Text>
                  <Button
                    size="sm"
                    variant="secondary"
                    label="Voltar às tarefas"
                    onClick={() => setNavView("tasks")}
                  />
                </HStack>

                <Grid columns={{ minWidth: 160, max: 4 }} gap={4}>
                  <Card padding={5}>
                    <VStack gap={1}>
                      <Text type="supporting" color="secondary">
                        Riscos críticos
                      </Text>
                      <Heading level={2}>
                        {activeAlerts.filter((t) => t.agentAlert?.severity === "critical").length}
                      </Heading>
                    </VStack>
                  </Card>
                  <Card padding={5}>
                    <VStack gap={1}>
                      <Text type="supporting" color="secondary">
                        Alertas preventivos
                      </Text>
                      <Heading level={2}>
                        {activeAlerts.filter((t) => t.agentAlert?.severity === "warning").length}
                      </Heading>
                    </VStack>
                  </Card>
                  <Card padding={5}>
                    <VStack gap={1}>
                      <Text type="supporting" color="secondary">
                        Escalonados (SLA)
                      </Text>
                      <Heading level={2}>
                        {activeAlerts.filter((t) => t.agentAlert?.escalated).length}
                      </Heading>
                    </VStack>
                  </Card>
                  <Card padding={5}>
                    <VStack gap={1}>
                      <Text type="supporting" color="secondary">
                        Tarefas concluídas
                      </Text>
                      <Heading level={2}>
                        {state.tasks.filter((t) => t.status === "done").length}/{state.tasks.length}
                      </Heading>
                    </VStack>
                  </Card>
                </Grid>

                <Card padding={0}>
                  <Table
                    data={directorRows}
                    columns={directorColumns}
                    idKey="id"
                    hasHover
                    density="balanced"
                  />
                </Card>
              </VStack>
            ) : (
              <VStack gap={5} paddingBlockEnd={6}>
                {/* Quick Create 1-line Bar */}
                <Card padding={4}>
                  <HStack gap={3} wrap="wrap" vAlign="center">
                    <StackItem size="fill" style={{ minWidth: 200 }}>
                      <TextInput
                        label="Nova tarefa"
                        isLabelHidden
                        size="md"
                        placeholder="+ Nova tarefa e tecle Enter..."
                        value={newTaskTitle}
                        onChange={setNewTaskTitle}
                        onEnter={handleCreateTask}
                        width="100%"
                      />
                    </StackItem>
                    {selectedClientId === "all" && (
                      <Selector
                        label="Cliente"
                        isLabelHidden
                        size="md"
                        value={newTaskClientId}
                        onChange={(val) => val && setNewTaskClientId(val)}
                        options={clientOptions}
                        width={170}
                      />
                    )}
                    <Selector
                      label="Prioridade"
                      isLabelHidden
                      size="md"
                      value={newTaskPriority}
                      onChange={(val) => val && setNewTaskPriority(val as TaskPriority)}
                      options={priorityOptions}
                      width={130}
                    />
                    <Button
                      size="md"
                      variant="primary"
                      label="Adicionar"
                      onClick={handleCreateTask}
                    />
                  </HStack>
                </Card>

                {/* Status-Grouped Task List */}
                {filteredTasks.length === 0 ? (
                  <EmptyState
                    title="Nenhuma tarefa encontrada"
                    description="Ajuste o filtro ou crie uma nova tarefa acima."
                    actions={
                      <Button
                        size="sm"
                        variant="secondary"
                        label="Limpar filtros"
                        onClick={() => {
                          setSearchQuery("");
                          setNavView("tasks");
                          setSelectedClientId("all");
                        }}
                      />
                    }
                  />
                ) : (
                  <VStack gap={5}>
                    {TASK_STATUSES.map((st) => {
                      const groupTasks = filteredTasks.filter((t) => t.status === st.id);
                      if (groupTasks.length === 0) return null;

                      return (
                        <Collapsible
                          key={st.id}
                          defaultIsOpen
                          trigger={
                            <HStack gap={2} vAlign="center">
                              <StatusDot
                                variant={STATUS_DOT_VARIANT[st.id]}
                                label={st.label}
                              />
                              <Text weight="semibold">{st.label}</Text>
                              <Badge label={String(groupTasks.length)} />
                            </HStack>
                          }
                        >
                          <Card padding={0}>
                            <List hasDividers edge="bleed" density="balanced">
                              {groupTasks.map((t) => {
                                const client = clientMap.get(t.clientId);
                                const isExpanded = expandedTaskId === t.id;
                                const doneSubs = t.subtasks.filter((s) => s.done).length;
                                const subDraft = subtaskDrafts[t.id] ?? "";

                                return (
                                  <ListItem
                                    key={t.id}
                                    align="start"
                                    startContent={
                                      <CheckboxInput
                                        label={t.title}
                                        isLabelHidden
                                        value={t.status === "done"}
                                        onChange={(checked) =>
                                          handleSetTaskStatus(
                                            t.id,
                                            checked ? "done" : "in_progress",
                                          )
                                        }
                                      />
                                    }
                                    label={
                                      <HStack gap={2} vAlign="center" wrap="wrap">
                                        <Text type="code" color="secondary">
                                          {t.code}
                                        </Text>
                                        <Text
                                          weight="semibold"
                                          hasStrikethrough={t.status === "done"}
                                        >
                                          {t.title}
                                        </Text>
                                        {t.agentAlert && t.status !== "done" && (
                                          <Badge
                                            variant={
                                              t.agentAlert.severity === "critical"
                                                ? "error"
                                                : "warning"
                                            }
                                            label={
                                              t.agentAlert.severity === "critical"
                                                ? "Crítico no ar"
                                                : "Alerta no ar"
                                            }
                                          />
                                        )}
                                        {t.agentAlert?.escalated && t.status !== "done" && (
                                          <Badge variant="error" label="Escalonado" />
                                        )}
                                      </HStack>
                                    }
                                    description={
                                      <VStack gap={2} paddingBlockStart={1}>
                                        <HStack gap={2} vAlign="center" wrap="wrap">
                                          <StatusDot
                                            variant={HEALTH_DOT_VARIANT[client?.health ?? "ok"]}
                                            label={client?.name ?? ""}
                                          />
                                          <Text type="supporting" color="secondary">
                                            {client?.name} · {client?.channel}
                                          </Text>
                                          <StatusDot
                                            variant={PRIORITY_DOT_VARIANT[t.priority]}
                                            label={priorityLabel(t.priority)}
                                          />
                                          <Text type="supporting" color="secondary">
                                            {priorityLabel(t.priority)} · {t.due}
                                            {t.subtasks.length > 0
                                              ? ` · ${doneSubs}/${t.subtasks.length} subtarefas`
                                              : ""}
                                          </Text>
                                        </HStack>

                                        {t.subtasks.length > 0 && (
                                          <VStack gap={1.5} paddingBlockStart={1} paddingInlineStart={1}>
                                            {t.subtasks.map((sub) => (
                                              <CheckboxInput
                                                key={sub.id}
                                                size="sm"
                                                label={
                                                  sub.fromAgent
                                                    ? `${sub.label} (sugerida pelo agente)`
                                                    : sub.label
                                                }
                                                value={sub.done}
                                                onChange={() => handleToggleSubtask(t.id, sub.id)}
                                              />
                                            ))}
                                          </VStack>
                                        )}

                                        {isExpanded && (
                                          <VStack gap={3} paddingBlockStart={3}>
                                            <Divider />
                                            <HStack gap={3} wrap="wrap" vAlign="center">
                                              <Selector
                                                label="Status"
                                                size="sm"
                                                value={t.status}
                                                onChange={(val) =>
                                                  val &&
                                                  handleSetTaskStatus(t.id, val as TaskStatus)
                                                }
                                                options={statusOptions}
                                                width={150}
                                              />
                                              <Selector
                                                label="Prioridade"
                                                size="sm"
                                                value={t.priority}
                                                onChange={(val) =>
                                                  val &&
                                                  handleSetTaskPriority(t.id, val as TaskPriority)
                                                }
                                                options={priorityOptions}
                                                width={130}
                                              />
                                            </HStack>
                                            <HStack gap={3} vAlign="center">
                                              <StackItem size="fill">
                                                <TextInput
                                                  label="Adicionar subtarefa"
                                                  isLabelHidden
                                                  size="sm"
                                                  placeholder="Adicionar subtarefa manual..."
                                                  value={subDraft}
                                                  onChange={(val) =>
                                                    setSubtaskDrafts((prev) => ({
                                                      ...prev,
                                                      [t.id]: val,
                                                    }))
                                                  }
                                                  onEnter={() => handleAddSubtask(t.id)}
                                                  width="100%"
                                                />
                                              </StackItem>
                                              <Button
                                                size="sm"
                                                variant="secondary"
                                                label="Adicionar"
                                                onClick={() => handleAddSubtask(t.id)}
                                              />
                                            </HStack>
                                          </VStack>
                                        )}
                                      </VStack>
                                    }
                                    endContent={
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        label={isExpanded ? "Fechar" : "Editar"}
                                        onClick={() =>
                                          setExpandedTaskId((cur) => (cur === t.id ? null : t.id))
                                        }
                                      />
                                    }
                                  />
                                );
                              })}
                            </List>
                          </Card>
                        </Collapsible>
                      );
                    })}
                  </VStack>
                )}
              </VStack>
            )}
          </LayoutContent>
        }
        end={
          isCompactViewport ? undefined : (
            <LayoutPanel
              width={408}
              hasDivider
              padding={0}
              isScrollable={false}
              label="Agente Pessoal"
            >
              {companionContent}
            </LayoutPanel>
          )
        }
      />

      {isCompactViewport && (
        <BottomSheet
          isOpen={isCompanionSheetOpen}
          onOpenChange={setIsCompanionSheetOpen}
          label="Seu Agente Pessoal"
          height="tall"
          padding={0}
        >
          {companionContent}
        </BottomSheet>
      )}
    </AppShell>
  );
}
