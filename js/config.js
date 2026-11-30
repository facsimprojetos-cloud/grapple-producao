// Configuração pública do app (a chave publicável do Supabase é feita para ficar no front-end;
// a proteção dos dados é feita por login + RLS + funções com checagem de perfil no banco).
export const SUPABASE_URL = 'https://swledaccsxcqpffjvtdh.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_CP90sN-553zB3BfUW05NTA_S5ZVPNrP';
export const SCHEMA = 'grapple';
export const EMPRESA = 'GRAPPLE SPORT';

// Dados que saem no PDF do orçamento. Edite aqui quando algo mudar.
// ⚠️ Campos marcados [PREENCHER] ainda não foram informados pelo cliente.
export const EMPRESA_PDF = {
  nome: 'Grapple Sport',
  slogan: 'KIMONOS & UNIFORMES ESPORTIVOS',
  cidade: '[PREENCHER cidade]',
  assunto: 'Orçamento de kimonos e uniformes esportivos personalizados',
  entradaPercentual: 50,
  pixDescontoPercentual: 0,
  cartaoParcelas: 1,
  banco: ['[PREENCHER banco · PIX]'],
  informacoes: [
    'Peças personalizadas são produzidas exclusivamente para a sua equipe e não aceitam troca ou devolução.',
    'A produção começa após a aprovação da arte e o pagamento da entrada.',
    'O prazo de entrega conta em dias úteis a partir da confirmação do pedido.'
  ],
  despedida: ['Estamos à disposição para qualquer esclarecimento.', 'Equipe Grapple Sport'],
  rodape: '[PREENCHER site · e-mail · telefone/WhatsApp · endereço]'
};
