import type { ReactNode, SVGProps } from "react";

// Drawings of the approved prototype (docs/prototipo-calmo/telas.js). They take the color of whoever holds them.

function lineIcon(paths: ReactNode) {
  return function LineIcon(props: SVGProps<SVGSVGElement>) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        {...props}
      >
        {paths}
      </svg>
    );
  };
}

export const TodayIcon = lineIcon(
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
  </>,
);

export const TasksIcon = lineIcon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="m8 12.3 2.7 2.7L16 9.6" />
  </>,
);

export const AlertsIcon = lineIcon(
  <>
    <path d="M12 4 2.8 20h18.4L12 4Z" />
    <path d="M12 10v4.5M12 17.2v.1" />
  </>,
);

export const DirectorIcon = lineIcon(<path d="M6 16v-5M12 16V4.5M18 16V8M3.5 20.5h17" />);

export const PlusIcon = lineIcon(<path d="M12 5v14M5 12h14" />);

export const LinkIcon = lineIcon(
  <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
);

export const OpenUpIcon = lineIcon(<path d="m6 15 6-6 6 6" />);

export const ChevronRightIcon = lineIcon(<path d="m9 6 6 6-6 6" />);

export const WaitingIcon = lineIcon(
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3.2 2" />
  </>,
);

export const BackIcon = lineIcon(<path d="m15 5-7 7 7 7" />);

export const ClientsIcon = lineIcon(
  <>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20c.4-3.8 2.9-6 6.5-6s6.1 2.2 6.5 6M15.5 4.8a3.5 3.5 0 0 1 0 6.4M18 14.6c2 .8 3.2 2.7 3.5 5.4" />
  </>,
);

/** The screens, in the order of the menu and of the dock. */
export const DESTINATIONS = [
  { view: "today", label: "Hoje", icon: TodayIcon },
  { view: "tasks", label: "Tarefas", icon: TasksIcon },
  { view: "clients", label: "Clientes", icon: ClientsIcon },
  { view: "alerts", label: "Alertas", icon: AlertsIcon },
  { view: "director", label: "Diretoria", icon: DirectorIcon },
] as const;

/** The Inout mark: the name goes beside it, so it is decoration. */
export function InoutMark() {
  return (
    <svg width={20} height={20} viewBox="0 0 20 20" aria-hidden="true">
      <rect width="20" height="20" rx="5" fill="var(--color-title)" />
      <rect x="5" y="5" width="4" height="10" rx="1" fill="var(--color-on-action)" />
      <rect x="11.6" y="5.6" width="2.8" height="8.8" rx=".6" fill="none" stroke="var(--color-on-action)" strokeWidth={1.2} />
    </svg>
  );
}

const ANGLE = "M7.8 18 12.14 10.67Q12.6 9.9 13.5 9.9H15.6L11.3 18 15.6 26.1H13.5Q12.6 26.1 12.14 25.33Z";

/** The agent's symbol, the one place of a screen with the brand gradient (frame.css). */
export function AgentMark() {
  return (
    <svg className="inout-agent-mark" width={36} height={36} viewBox="0 0 36 36" fill="currentColor" aria-hidden="true">
      <path d={ANGLE} />
      <path d={ANGLE} transform="matrix(-1 0 0 1 36 0)" />
    </svg>
  );
}
