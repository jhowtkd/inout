// Toda a ficção do protótipo mora aqui. Nenhum nome, código ou valor vem de cliente, pessoa ou conta real.
// Contas que precisam fechar entre as telas:
//   41 atrasadas com a agência + 31 com o cliente = 72 em atraso; com 3 a vencer e 96 sem prazo, 171 abertas.
//   31 com o cliente = 18 da Clínica Girassol + 3 + 3 + 2 dos três seguintes + 5 clientes com 1 (9 clientes).
//   26 atrasos da Clínica Girassol = 8 com a agência + 18 em 11 assuntos; os três sugeridos somam 9.
//   R$ 64 mil = 18,0 + 13,4 + 11,5 + 10,2 + 10,9 (outros 5 clientes, entre eles os R$ 3,1 mil da Clínica Girassol).
window.FICCAO = {
  eu: { nome: "Ana Exemplo", iniciais: "AE" },
  checou: "08:30",
  grupos: { atrasadas: 41, "a-vencer": 3, "sem-prazo": 96, "com-cliente": 31 },
  abertas: 171,
  emAtraso: 72,

  // dia, número, o que vai embaixo (só número = prazos do dia) e a marca: hoje, ou prazo com círculo de contorno
  semana: [["seg", 20], ["ter", 21, "", "hoje"], ["qua", 22], ["qui", 23, "1 prazo", "prazo"], ["sex", 24], ["sáb", 25], ["dom", 26]],
  semanaCheia: [["seg", 6, 2], ["ter", 7, "9 prazos", "hoje"], ["qua", 8, "livre"], ["qui", 9, 2], ["sex", 10, 1], ["sáb", 11], ["dom", 12]],

  // etapa: 0 a 7, na ordem de ETAPAS (telas.js)
  hoje: [
    { cod: "IN-9001", titulo: "Plano de mídia de Páscoa", cliente: "Clínica Girassol", etapa: 3, prazo: "9 mar" },
    { cod: "IN-9002", titulo: "Fotos do cardápio novo", cliente: "Padaria Três Trigos", etapa: 2, prazo: "13 mar" },
    { cod: "IN-9003", titulo: "Página de matrículas", cliente: "Academia Passo Firme", etapa: 4, prazo: "15 mar" },
  ],
  cheio: [
    { cod: "IN-9031", titulo: "Convite do dia das portas abertas", cliente: "Escola Monte Azul", etapa: 2 },
    { cod: "IN-9032", titulo: "Vídeo da coleção de armações", cliente: "Ótica Farol", etapa: 3 },
    { cod: "IN-9033", titulo: "Cartaz do café da manhã", cliente: "Hotel Vila Serena", etapa: 2 },
  ],
  listas: {
    atrasadas: {
      urgentes: ["IN-9001", "IN-9002", "IN-9003"],
      recentes: [
        { cod: "IN-9011", titulo: "Posts da semana do leitor", cliente: "Livraria Capivara", etapa: 3, prazo: "17 mar" },
        { cod: "IN-9012", titulo: "Etiquetas da linha filhote", cliente: "Pet Shop Focinho", etapa: 1, prazo: "16 mar" },
        { cod: "IN-9013", titulo: "Tabela de sabores", cliente: "Sorveteria Brisa", etapa: 2, prazo: "14 mar" },
      ],
    },
    "a-vencer": [
      { cod: "IN-9005", titulo: "Vitrine de outono", cliente: "Padaria Três Trigos", etapa: 3, prazo: "23 mar" },
      { cod: "IN-9006", titulo: "Aulas abertas de abril", cliente: "Academia Passo Firme", etapa: 2, prazo: "28 mar" },
      { cod: "IN-9004", titulo: "Campanha de inverno", cliente: "Livraria Capivara", etapa: 1, prazo: "30 mar" },
    ],
    "sem-prazo": [
      { cod: "IN-9007", titulo: "Clube do livro", cliente: "Livraria Capivara", etapa: 1 },
      { cod: "IN-9021", titulo: "Guia de medidas", cliente: "Móveis Jatobá", etapa: 0 },
      { cod: "IN-9022", titulo: "Banco de fotos dos quartos", cliente: "Hotel Vila Serena", etapa: 0 },
      { cod: "IN-9023", titulo: "Perguntas sobre banho e tosa", cliente: "Pet Shop Focinho", etapa: 0 },
      { cod: "IN-9024", titulo: "Placa do balcão", cliente: "Sorveteria Brisa", etapa: 0 },
      { cod: "IN-9025", titulo: "Roteiro de boas-vindas", cliente: "Escola Monte Azul", etapa: 0 },
    ],
    "com-cliente": [
      { cod: "IN-9041", titulo: "Fachada da recepção", cliente: "Clínica Girassol", etapa: 6, prazo: "28 nov" },
      { cod: "IN-9042", titulo: "Pesquisa de satisfação", cliente: "Clínica Girassol", etapa: 6, prazo: "5 dez" },
      { cod: "IN-9043", titulo: "Roteiro da Semana da Saúde", cliente: "Clínica Girassol", etapa: 5, prazo: "12 jan" },
      { cod: "IN-9044", titulo: "Legenda da Semana da Saúde", cliente: "Clínica Girassol", etapa: 5, prazo: "16 jan" },
      { cod: "IN-9045", titulo: "Gravação das especialistas", cliente: "Clínica Girassol", etapa: 6, prazo: "26 jan" },
      { cod: "IN-9046", titulo: "Texto do folheto", cliente: "Clínica Girassol", etapa: 5, prazo: "2 fev" },
    ],
  },

  tarefa: {
    descricao: [
      "Montar o plano de mídia da campanha de Páscoa, com verba total de R$ 5 mil.",
      "Divisão por canal: R$ 2,5 mil em vídeos curtos e R$ 1,5 mil em anúncios de busca.",
    ],
    resto: "O público é quem mora a até 10 km da clínica. A campanha sai do ar no domingo de Páscoa.",
    subtarefa: { cod: "IN-9008", titulo: "Levantar datas e horários especiais", prazo: "6 mar" },
    historico: ["14 mar: Bruno Modelo avançou para Fazendo", "2 mar: Carla Amostra criou a tarefa"],
  },
  tarefaSemTipo: {
    descricao: ["Primeira conversa sobre a campanha de inverno: tema, período e peças que a livraria imagina."],
    historico: ["20 mar: Ana Exemplo avançou para Briefing"],
  },

  alertas: [
    { conta: "Girassol Centro", desde: "1 mar", dias: 20, texto: "Confira a forma de pagamento e se há campanha ativa." },
    { conta: "Girassol Norte", desde: "18 mar", dias: 3, texto: "Confira se a campanha terminou ou se foi pausada." },
  ],
  resolvidos: [
    { titulo: "Dados atrasados em 4 contas", como: "A leitura voltou no dia seguinte", quando: "16 mar" },
    { titulo: "Gasto acima do ritmo", como: "Ótica Farol reduziu o valor por dia", quando: "14 mar" },
  ],

  clientes: [
    { nome: "Clínica Girassol", iniciais: "CG", motivo: "Duas contas sem gasto" },
    { nome: "Padaria Três Trigos", iniciais: "TT", motivo: "Vitrine de outono vence na quinta", prazo: "23 mar" },
    { nome: "Academia Passo Firme", iniciais: "PF", motivo: "Página de matrículas é urgente e atrasou", prazo: "15 mar" },
  ],
  esperando: [
    { nome: "Escola Monte Azul", iniciais: "MA", desde: "2 fev", n: 3 },
    { nome: "Ótica Farol", iniciais: "OF", desde: "14 fev", n: 3 },
    { nome: "Hotel Vila Serena", iniciais: "VS", desde: "27 fev", n: 2 },
  ],

  // ordem: posição por antiguidade do primeiro prazo
  assuntos: [
    { id: "saude", nome: "Semana da Saúde", itens: "roteiro, arte e legenda", n: 4, prazo: "12 jan", data: "12/01", ordem: 3 },
    { id: "videos", nome: "Vídeos das especialistas", itens: "gravação e edição", n: 3, prazo: "26 jan", data: "26/01", ordem: 4 },
    { id: "folheto", nome: "Folheto de boas-vindas", itens: "texto e arte", n: 2, prazo: "2 fev", data: "02/02", ordem: 5 },
    { id: "site", nome: "Site da unidade Norte", itens: "fotos e textos", n: 2, prazo: "9 fev", data: "09/02", ordem: 6 },
    { id: "fachada", nome: "Fachada da recepção", itens: "medidas", n: 1, prazo: "28 nov", data: "28/11", ordem: 1 },
    { id: "pesquisa", nome: "Pesquisa de satisfação", itens: "perguntas", n: 1, prazo: "5 dez", data: "05/12", ordem: 2 },
    { id: "convenios", nome: "Convênios aceitos", itens: "lista", n: 1, prazo: "16 fev", data: "16/02", ordem: 7 },
    { id: "vacinas", nome: "Calendário de vacinas", itens: "datas", n: 1, prazo: "23 fev", data: "23/02", ordem: 8 },
    { id: "retorno", nome: "E-mail de retorno", itens: "texto", n: 1, prazo: "2 mar", data: "02/03", ordem: 9 },
    { id: "mapa", nome: "Perfil no mapa", itens: "horários", n: 1, prazo: "8 mar", data: "08/03", ordem: 10 },
    { id: "cartao", nome: "Cartão de aniversário", itens: "arte", n: 1, prazo: "14 mar", data: "14/03", ordem: 11 },
  ],

  // nome, nome curto (celular) e parte do gasto, em %
  gasto: [
    ["Livraria Capivara", "Capivara", 28],
    ["Pet Shop Focinho", "Focinho", 21],
    ["Móveis Jatobá", "Jatobá", 18],
    ["Ótica Farol", "Farol", 16],
    ["Outros 5", "Outros 5", 17],
  ],
};
