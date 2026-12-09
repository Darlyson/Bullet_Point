# Próximos passos

Lista viva: marque com `[x]` o que terminar e mova para `VERSOES.md`. A ordem é a sugerida; mude à vontade.

## Agora

- [x] Instalar a 0.1.3 e testar o arraste do app (confirmado em 2026-11-25: funciona).
- [ ] Se voltar a parar de responder: avisar **sem fechar o app**, para medir.

## Em seguida (roteiro do README)

- [x] **Filtro global por tópico** (0.1.4).
- [x] **Desktop**: atalhos globais e ícone na bandeja do sistema (0.1.5).
- [x] **Google Calendar**: eventos do diário ↔ calendário (0.1.6).
- [x] **Sincronização em nuvem** (Supabase) entre PC e celular (0.1.7).

## Melhoria gradual por módulo (1 módulo = 1 tarefa)

- [x] **Módulo 1 — ▶ YouTube**: player customizado 16:9 proporcional com hover instantâneo, configurações completas (velocidade, legendas + tradução automática, repetir, aleatório, abrir no YouTube), fila de playlist + "A seguir", modo Só Áudio compacto com auto-redimensionamento, atalhos de teclado, ícones SVG e sincronização da memória na nuvem (0.1.9).
- [x] **Módulo 2 — ⏱ Foco**: anel circular SVG, presets rápidos, ciclo Pomodoro automático (`● ● ○ ○`), meta diária editável, som ambiente offline (Chuva/Marrom/Rosa com auto-pausa), `+5m`, check-in pós-sessão, registro manual com hora de início/término e edição inline de sessões.
- [x] **Módulo 3 — • Diário**: Rapid Logging por prefixo (`-`, `o HH:MM`, `*`, `!`), signifiers `★`/`!`, subtarefas (`↖`/`↘`), agendamento `<` + desfazer migração `↩`, revisão noturna, reflexão AM/PM com humor sincronizada na nuvem, busca em todas as datas, botão `▶ Focar` e topo/composer minimalistas.
- [x] **Módulo 4 — 📅 Calendário**: 3 visões (Mês, Semana com timeblocking + linha da hora atual, Agenda), camadas ligáveis (Eventos, Tarefas, Foco, Humor), arraste nativo por ponteiro (dia ↔ horário ↔ faixa Dia), eventos recorrentes, botão de sync Google Agenda (`↻`), edição completa, Metas do mês (BuJo Monthly Log) e painel lateral adaptativo com auto-recolhimento.
- [x] **Módulo 5 — ✔ Hábitos**: padrão TickTick (Grade/Lista, 7 dias com anel circular, painel lateral com 6 cartões, Melhor sequência, calendário mensal, gráfico Metas diárias, frações, meta + mínimo, data de início e lembretes) (0.1.8).
- [x] **Módulo 6 — ✎ Notas**: templates/coleções BuJo, Markdown leve com `Ver` como padrão + barra de formatação, `[[Links entre notas]]` + backlinks, `→ Hoje` nos checklists, 10 cores de papel (escuros e médios com alto contraste), lista recolhível com prévia formatada, exportar `.md`, fechar nota `✕` e exclusão inline instantânea.
- [x] **Módulo 7 — ☀ Hoje**: cockpit rápido do agora com saudação, barra única de progresso do dia (foco + hábitos + tarefas), intenção sincronizada com o Diário, destaque de próximo compromisso / ao vivo, puxar atrasadas em 1 clique, prioridades `★` com `▶ Focar`, hábitos em pílulas com frações/meta real e filtro `Só pendentes`.
- [x] **Módulo 8 — ◆ Tópicos**: cards compactos em grade, paleta visual de cores sincronizada com hábitos e `+ Novo tópico…` em qualquer seletor (0.1.8).
- [x] **Módulo 9 — 📊 Gráficos**: 3 abas (`Geral` · `Foco` · `Hábitos & Humor`), mapa de calor de consistência, qualidade do foco (`🎯/😐/😵`), turno mais produtivo, foco por dia da semana, cálculo real de hábitos com frações/sequência (`🔥`) e humor do Diário com correlação (0.1.10).

## Fase intermediária — Layouts, Virada do Dia e Interações entre Módulos

- [x] **Modelos de tela (`⊞ Modelos`) estilo Unity/Photoshop** (5 presets com mini-mapa SVG: Estação 4 Colunas, Foco Profundo, Planejamento, Comando Completo, Revisão & Análise) + **Modo Lateral (`◨`) no YouTube**.
- [x] **Virada automática do dia (`useToday()`)**: atualizar automaticamente todas as janelas (`Hoje`, `Diário`, `Calendário`, `Hábitos`, `Foco`, `Gráficos`) quando o relógio passar da meia-noite ou o PC acordar da suspensão, sem precisar trocar de aba.
- [x] **Diário ↔ Calendário (vai e vem de data)**: selecionar/navegar de data no Diário também destaca/move o Calendário para o mesmo dia.
- [x] **Foco ↔ YouTube**: opção no `⚙` do Foco para dar play ao iniciar Foco, pausar na Pausa e carregar automaticamente a playlist vinculada ao tópico escolhido.
- [x] **Foco ↔ Hábitos (minutos automáticos)**: ao concluir sessão de Foco de um tópico, somar os minutos automaticamente em hábitos ativos do mesmo tópico com unidade em `Minutos`.
- [x] **Diário / Hoje → Foco em 1 clique**: clicar em `▶` na tarefa já carrega e inicia o cronômetro se o Foco estiver parado.
- [x] **Diário → Notas (`[[Nome da Nota]]`)**: menção `[[Nota]]` no Diário, Hoje e Calendário vira link clicável que abre a nota direto na janela **✎ Notas** (0.1.11).
- [x] **Foco → Calendário (blocos coloridos unificados)**: sessões de foco com tópico aparecem na cor da tag no Calendário e se unificam automaticamente com tarefas/eventos do mesmo nome no dia (0.1.11).

## Depois (mobile)

- [ ] **Android** (Capacitor) + Health Connect para smart band (sono, passos, batimentos). Fica por último: ainda não há smart band.

## Ideias soltas

- [x] Diminuir o tamanho do código carregado ao abrir (o build avisa que o pacote principal passa de 500 kB; os gráficos podem carregar só quando a janela de Gráficos abrir) (0.1.8).
- [x] Abrir junto com o Windows (já escondido na bandeja), com opção de ligar/desligar (0.1.8).
- [ ] Deixar trocar as teclas dos atalhos globais.
- [x] Atualização automática do app instalado, para não precisar rodar o instalador a cada versão (0.1.11).
