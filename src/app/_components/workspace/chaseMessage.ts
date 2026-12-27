export type Channel = "whatsapp" | "email";
export type Tone = "normal" | "formal";
export interface MessageItem {
  title: string;
  items: string;
  deadline: string;
}

const numbers = ["Zero", "Um", "Dois", "Três", "Quatro", "Cinco", "Seis", "Sete", "Oito", "Nove", "Dez", "Onze"];

export function topicQuantity(count: number) {
  return `${numbers[count] ?? count} ${count === 1 ? "assunto" : "assuntos"}`;
}

/** The approved copy uses only the fields displayed beside each checked topic. */
export function chaseMessage(rows: readonly MessageItem[], channel: Channel, tone: Tone) {
  if (!rows.length) return { subject: "", body: "" };
  const one = rows.length === 1;
  const quantity = topicQuantity(rows.length);
  const formal = tone === "formal";
  const email = channel === "email";
  const subject = formal
    ? `${quantity} ${one ? "aguarda" : "aguardam"} o retorno de vocês`
    : `${quantity} para vocês responderem`;
  const opening = formal
    ? `${email ? "Prezados,\n\n" : "Olá. "}Para dar sequência ao trabalho, precisamos do retorno de vocês em ${quantity.toLowerCase()}:`
    : `${email ? "Olá" : "Oi"}, tudo bem? ${quantity} ${one ? "precisa" : "precisam"} do retorno de vocês para andar:`;
  const list = rows.map(({ title, items, deadline }, index) => `${index + 1}. ${title === items ? title : title + ": " + items} (prazo era ${deadline})`);
  const who = one ? "ele" : "algum deles";
  const closing = formal
    ? `Caso ${who} não seja mais necessário, basta nos avisar para que possamos encerrá-lo.`
    : `Se ${who} não vale mais, é só me avisar que eu encerro.`;
  return { subject: email ? subject : "", body: [opening, list.join("\n"), closing].join("\n\n") };
}

/** Budget the entire ASCII URL after escaping, including the email subject and CRLF (RFC 6068). */
export function chaseLink(channel: Channel, { subject, body }: ReturnType<typeof chaseMessage>) {
  // Unicode mode treats a valid surrogate pair as one code point, leaving only lone halves to replace.
  const encode = (text: string) => encodeURIComponent(text.replace(/[\uD800-\uDFFF]/gu, "\uFFFD"));
  const email = channel === "email";
  const url = email
    ? `mailto:?subject=${encode(subject.replace(/[\r\n]+/g, " "))}&body=${encode(body.replace(/\r?\n/g, "\r\n"))}`
    : `https://wa.me/?text=${encode(body)}`;
  return url.length <= (email ? 1800 : 3600) ? url : null;
}
