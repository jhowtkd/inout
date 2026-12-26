import { Text } from "@astryxdesign/core/Text";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { formatCount } from "./labels";

/** The open alerts beside their screen in the menu and in the dock. Null is not zero: they could not be counted. */
export function AlertCount({ count, className }: { count: number | null; className?: string }) {
  return (
    <Text as="span" className={className} color={className ? undefined : "secondary"}>
      {count === null ? (
        <>
          <span aria-hidden="true">–</span>
          <VisuallyHidden> quantidade não carregada</VisuallyHidden>
        </>
      ) : (
        <>
          {formatCount(count)}
          <VisuallyHidden> {count === 1 ? "aberto" : "abertos"}</VisuallyHidden>
        </>
      )}
    </Text>
  );
}
