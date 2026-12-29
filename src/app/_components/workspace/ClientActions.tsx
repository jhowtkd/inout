"use client";

import { useState } from "react";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { HStack } from "@astryxdesign/core/Layout";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { useToast } from "@astryxdesign/core/Toast";
import { deleteClientAction, setClientArchivedAction } from "@/app/actions";
import type { ClientSummary, Workstream } from "@/data/types";
import { useActionFeedback } from "./useActionFeedback";
import { useIsPhone } from "./useViewport";
import { WorkstreamDialog } from "./WorkstreamDialog";

type PendingConfirm = "archive" | "delete" | "deleteBlocked" | null;

/** Edit, archive and delete for the client in the header: "Editar" apart in Tarefas, all in one menu on the client's page. */
export function ClientActions({
  client,
  workstreams,
  isAdmin,
  isMenuOnly = false,
  onEdit,
  onRemoved,
  onManageAccounts,
}: {
  client: ClientSummary;
  workstreams: Workstream[];
  isAdmin: boolean;
  isMenuOnly?: boolean;
  onEdit: () => void;
  onRemoved: () => void;
  onManageAccounts: () => void;
}) {
  const runAction = useActionFeedback();
  const isPhone = useIsPhone();
  const controlSize = isMenuOnly ? "lg" : isPhone ? "md" : "sm";
  const showToast = useToast();
  const [confirm, setConfirm] = useState<PendingConfirm>(null);
  const [blockedMessage, setBlockedMessage] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [isManagingFronts, setIsManagingFronts] = useState(false);

  // Archiving is also the fallback offered after a refused deletion.
  const errorToastId = `client:remove:${client.id}`;
  const cancelLabel = isBusy ? "Aguarde…" : "Cancelar";
  const handleConfirmOpenChange = (isOpen: boolean) => {
    if (!isOpen && !isBusy) setConfirm(null);
  };

  const archive = async () => {
    setIsBusy(true);
    const result = await runAction(setClientArchivedAction(client.id, true), { errorToastId });
    setIsBusy(false);
    setConfirm(null);
    if (!result.ok) return;
    onRemoved();
    const dismiss = showToast({
      body: `${client.name} foi arquivado.`,
      endContent: (
        <Button
          label="Desfazer"
          variant="ghost"
          size="sm"
          onClick={async () => {
            dismiss();
            await runAction(setClientArchivedAction(client.id, false, result.data.archivedAt!), {
              errorToastId: `client:restore:${client.id}`,
              success: `${client.name} voltou para a lista.`,
            });
          }}
        />
      ),
    });
  };

  const remove = async () => {
    setIsBusy(true);
    const result = await runAction(deleteClientAction(client.id), {
      errorToastId,
      hasInlineFieldErrors: true,
    });
    setIsBusy(false);
    if (result.ok) {
      setConfirm(null);
      onRemoved();
      showToast({ body: `${client.name} foi excluído.` });
      return;
    }
    // Usually the client has tasks: offer to archive instead
    setBlockedMessage(result.error);
    setConfirm("deleteBlocked");
  };

  return (
    <HStack gap={2} vAlign="center">
      {isMenuOnly ? null : <Button size={controlSize} label="Editar cliente" variant="secondary" onClick={onEdit} />}
      <MoreMenu
        label={`Mais ações para ${client.name}`}
        variant={isMenuOnly ? "ghost" : "secondary"}
        size={controlSize}
        alignment="end"
        items={[
          ...(isMenuOnly ? [{ label: "Editar cliente", onClick: onEdit }] : []),
          { label: "Contas de anúncio", onClick: onManageAccounts },
          { type: "divider" },
          ...(isAdmin ? [{ label: "Gerenciar frentes", onClick: () => setIsManagingFronts(true) }] : []),
          { label: "Arquivar cliente", onClick: () => setConfirm("archive") },
          { type: "divider" },
          { label: "Excluir cliente", variant: "destructive", onClick: () => setConfirm("delete") },
        ]}
      />
      {isManagingFronts ? (
        <WorkstreamDialog
          client={client}
          workstreams={workstreams.filter((front) => front.clientId === client.id)}
          onClose={() => setIsManagingFronts(false)}
        />
      ) : null}
      <AlertDialog
        isOpen={confirm === "archive"}
        onOpenChange={handleConfirmOpenChange}
        title={`Arquivar ${client.name}?`}
        description="O cliente e as tarefas dele saem da navegação e da lista de tarefas. Nada é apagado."
        actionLabel="Arquivar"
        actionVariant="primary"
        cancelLabel={cancelLabel}
        isActionLoading={isBusy}
        onAction={archive}
      />
      <AlertDialog
        isOpen={confirm === "delete"}
        onOpenChange={handleConfirmOpenChange}
        title={`Excluir ${client.name}?`}
        description="O cliente é apagado de vez. Só é possível excluir um cliente sem tarefas."
        actionLabel="Excluir"
        cancelLabel={cancelLabel}
        isActionLoading={isBusy}
        onAction={remove}
      />
      <AlertDialog
        isOpen={confirm === "deleteBlocked"}
        onOpenChange={handleConfirmOpenChange}
        title="Não foi possível excluir"
        description={`${blockedMessage} Arquivar esconde o cliente e as tarefas sem apagar nada.`}
        actionLabel="Arquivar cliente"
        actionVariant="primary"
        cancelLabel={cancelLabel}
        isActionLoading={isBusy}
        onAction={archive}
      />
    </HStack>
  );
}
