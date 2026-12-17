"use client";

import { useRef, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Card } from "@astryxdesign/core/Card";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { List } from "@astryxdesign/core/List";
import { StatusDot } from "@astryxdesign/core/StatusDot";
import { Text } from "@astryxdesign/core/Text";
import type { ActivityType, ClientChannel, ClientSummary, TaskWithDetails, Workstream } from "@/data/types";
import { useChildEditors } from "./ChildTaskList";
import { STATUS_DOT_VARIANT, STATUS_GROUP_ORDER, STATUS_LABELS } from "./labels";
import { TaskItem } from "./TaskItem";

/** Tasks grouped by status (prototype): a collapsible header with a count, and the rows inside a Card. */
export function TaskGroups({
  tasks,
  clients,
  today,
  activityTypes,
  workstreams,
}: {
  tasks: TaskWithDetails[];
  clients: ClientSummary[];
  today: string;
  activityTypes: ActivityType[];
  workstreams: Workstream[];
}) {
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);
  // A deletion can finish after the user has switched editors.
  const expandedTaskRef = useRef<string | null>(null);
  // Keep the row and editor lists independent, even when a group move remounts both.
  const rowChildren = useChildEditors();
  const editorChildren = useChildEditors();
  const channelByClient = new Map<string, ClientChannel>(clients.map((client) => [client.id, client.channel]));

  return (
    <VStack gap={5}>
      {STATUS_GROUP_ORDER.map((status) => {
        const group = tasks.filter((task) => (task.derivedStatus ?? task.status) === status);
        if (group.length === 0) return null;
        return (
          <Collapsible
            key={status}
            defaultIsOpen
            trigger={
              <HStack gap={2} vAlign="center">
                <StatusDot variant={STATUS_DOT_VARIANT[status]} label={STATUS_LABELS[status]} />
                <Text weight="semibold">{STATUS_LABELS[status]}</Text>
                <Badge label={String(group.length)} />
              </HStack>
            }
          >
            <Card padding={0}>
              <List hasDividers edge="bleed" density="balanced">
                {group.map((task) => (
                  <TaskItem
                    key={task.id}
                    task={task}
                    clientChannel={channelByClient.get(task.clientId) ?? null}
                    today={today}
                    isExpanded={expandedTaskId === task.id}
                    onExpandedChange={(expanded) => {
                      if (!expanded && expandedTaskRef.current !== task.id) return;
                      expandedTaskRef.current = expanded ? task.id : null;
                      setExpandedTaskId(expandedTaskRef.current);
                      editorChildren.collapseAll();
                    }}
                    activityTypes={activityTypes}
                    workstreams={workstreams}
                    clients={clients}
                    rowChildren={rowChildren}
                    editorChildren={editorChildren}
                    depth={0}
                  />
                ))}
              </List>
            </Card>
          </Collapsible>
        );
      })}
    </VStack>
  );
}
