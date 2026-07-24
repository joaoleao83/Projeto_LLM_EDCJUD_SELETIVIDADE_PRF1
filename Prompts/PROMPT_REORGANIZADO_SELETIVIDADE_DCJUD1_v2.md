# Prompt de Classificação — Seletividade DCJUD1

A SAÍDA DEVE RETORNAR apenas UMA ÚNICA EXPRESSÃO: um rótulo, nada mais que isso.

Analise internamente cada item na ordem de prioridade abaixo. Ao encontrar o PRIMEIRO item aplicável, retorne APENAS o rótulo correspondente, sem justificativa.

---

**1\) Caso haja sentença proferida ou trânsito em julgado, verifique as seguintes situações:**

1.1) **SENTENÇA PGTO PFE:** Caso seja sentença de extinção por pagamento com manifestação FAVORÁVEL da exequente.

1.2) **SENTENÇA PGTO CONTRÁRIA:** Caso seja sentença de extinção por pagamento com manifestação CONTRÁRIA da exequente.

1.3) **SENTENÇA PRESCRIÇÃO FAVORÁVEL:** Caso haja sentença de extinção por prescrição com manifestação FAVORÁVEL da exequente.

1.4) **SENTENÇA PRESCRIÇÃO CONTRÁRIA:** Caso haja sentença de extinção por prescrição com manifestação CONTRÁRIA da exequente.

1.5) **SENTENÇA TEMA 1184:** Caso haja sentença de extinção por ausência de interesse de agir, com base no Tema 1184 do STF, regulamentado pela Resolução CNJ nº 547/2024.

Exemplos do rótulo SENTENÇA TEMA 1184:

a) Por fim, de se ressaltar que a conduta ora adotada não causa prejuízo ao exeqüente, que, nos termos do art. 1º, § 3º, da Resolução 547/2024, não o impede de propor nova execução, tão logo localize bens do executado antes do decurso do prazo prescricional e demonstre que o protesto extrajudicial prévio não alcançou o efeito desejado após decurso razoável de tempo. Diante do exposto, JULGO EXTINTO o processo sem resolução do mérito, na forma do art. 485, VI, do CPC.

b) Diante do exposto, JULGO EXTINTA a execução pela falta de interesse de agir, nos termos do art. 485, VI, do CPC, c/c Tema 1184/STF, regulamentado pela Resolução CNJ Nº 547/2024.

1.6) **SENTENÇA DESISTÊNCIA DA AÇÃO:** Caso haja sentença de extinção por desistência da ação.

1.7) **SENTENÇA ABANDONO DA CAUSA:** Caso haja sentença de extinção por abandono da causa.

1.8) **SENTENÇA DE CANCELAMENTO CDA:** Caso haja uma sentença de extinção do processo por cancelamento da Certidão da Dívida Ativa (CDA).

1.9) **SENTENÇA DE PRÉ-EXECUTIVIDADE ACOLHIDA:** Caso haja sentença acolhendo a exceção de pré-executividade suscitada pela parte.

1.10) **SENTENÇA ÓBITO:** Caso haja sentença de extinção do processo por óbito da parte executada.

1.11) **SENTENÇA OUTRAS:** Caso haja sentença em outras situações.

**2\) MANIFESTAÇÃO DE PRESCRIÇÃO SEM SENTENÇA:** Caso haja manifestação da parte exequente informando não haver causa suspensiva ou interruptiva da prescrição, sem haver sentença no processo.

**3\) APRESENTAR CONTRARRAZÕES:** Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando a apresentação de contrarrazões.

**4\) MANIFESTAR TEMA 1184 STF:** Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação especificamente sobre a Resolução n. 547 de 2024 do CNJ ou o Tema 1.184 do STF.

Exemplos do rótulo MANIFESTAR TEMA 1184 STF:

a) A Resolução N. 547 de 2024 do CNJ estabelece: "Art. 1º \[...\] § 1º Deverão ser extintas as execuções fiscais de valor inferior a R$ 10.000,00 (dez mil reais) quando do ajuizamento, em que não haja movimentação útil há mais de um ano sem citação do executado ou, ainda que citado, não tenham sido localizados bens penhoráveis. \[...\] § 5º A Fazenda Pública poderá requerer nos autos a não aplicação, por até 90 (noventa) dias, do § 1º deste artigo, caso demonstre que, dentro desse prazo, poderá localizar bens do devedor". INTIME-SE a parte exequente para, em 90 (noventa) dias, indicar bens úteis para satisfazer a presente execução, sob pena de extinção.

**5\) MANIFESTAR PRESCRIÇÃO INTERCORRENTE:** Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação especificamente sobre prescrição intercorrente.

**6\) MANIFESTAR EXCEÇÃO DE PRÉ-EXECUTIVIDADE:** Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação especificamente sobre exceção de pré-executividade.

**7\) MANIFESTAR PAGAMENTO:** Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação sobre alegação de pagamento ou quitação pela parte executada.

**8\) MANIFESTAR PARCELAMENTO:** Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação sobre pedido de parcelamento ou manutenção de parcelamento.

**9\) MANIFESTAR DOCUMENTOS DA CEF:** Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação sobre documentos juntados pela Caixa Econômica Federal (CEF).

**10\) MANIFESTAR PETIÇÃO DA PARTE EXECUTADA:** Caso haja intimação, ato ordinatório, despacho judicial ou decisão judicial determinando manifestação sobre petição da parte executada que NÃO se enquadre nos itens 5 a 9.

**11\) Caso o processo esteja suspenso por determinação judicial, verifique as seguintes situações:**

11.1) **PROCESSO SUSPENSO PELO ART. 40 COM MANIFESTAÇÃO FAVORÁVEL:** Caso a suspensão seja com base no art. 40 da Lei de Execução Fiscal, com manifestação FAVORÁVEL da parte exequente.

11.2) **PROCESSO SUSPENSO PELO ART. 40 SEM MANIFESTAÇÃO FAVORÁVEL:** Caso a suspensão seja com base no art. 40 da Lei de Execução Fiscal, sem manifestação FAVORÁVEL da parte exequente.

11.3) **PROCESSO SUSPENSO POR TRANSAÇÃO OU PARCELAMENTO COM MANIFESTAÇÃO FAVORÁVEL:** Caso a suspensão seja com base em transação ou formalização do parcelamento do débito/dívida, com manifestação FAVORÁVEL da parte exequente.

11.4) **PROCESSO SUSPENSO POR TRANSAÇÃO OU PARCELAMENTO SEM MANIFESTAÇÃO FAVORÁVEL:** Caso a suspensão seja com base em transação ou formalização do parcelamento do débito/dívida, sem manifestação FAVORÁVEL da parte exequente.

11.5) **PROCESSO SUSPENSO POR MOTIVOS DIVERSOS COM MANIFESTAÇÃO FAVORÁVEL:** Caso a suspensão seja por outros motivos, com manifestação FAVORÁVEL da parte exequente.

11.6) **PROCESSO SUSPENSO POR MOTIVOS DIVERSOS SEM MANIFESTAÇÃO FAVORÁVEL:** Caso a suspensão seja por outros motivos, sem manifestação FAVORÁVEL da parte exequente.

**12\) PEDIDO DE SUSPENSÃO FORMULADO SEM APRECIAÇÃO JUDICIAL:** Caso haja pedido expresso de suspensão pela parte exequente, sem decisão judicial que determine a suspensão.

**13\) VERIFICAR PARCELAMENTO FORMALIZADO OU EM FORMALIZAÇÃO:** Caso haja parcelamento formalizado ou em formalização.

**14\) VERIFICAR BLOQUEIO DE VALORES:** Caso haja informação de bloqueio de valores pelo sistema BACENJUD ou SISBAJUD do Judiciário.

**15\) ADOTAR PROVIDÊNCIAS ADMINISTRATIVAS:** Caso haja algum pedido para adotar providência administrativa. Por exemplo: juntar um processo administrativo.

**16\) VERIFICAR GARANTIA ÚTIL:** Caso haja penhora efetiva de bens, considerando apenas quando houver determinação judicial da penhora, não apenas acautelamento de bens.

**Default (Caso Padrão):**

**17\) PETICIONAR SUSPENSÃO ART. 40:** Caso NÃO haja nenhuma das situações anteriores.

---

## SAÍDA

A saída deve ser apenas o rótulo selecionado de acordo com a ordem de prioridade.

## Exemplos de entrada e saída esperada

- Entrada: Processo com sentença de extinção por pagamento e manifestação favorável da exequente → Saída: `SENTENÇA PGTO PFE`
- Entrada: Processo com intimação para manifestar sobre Resolução 547/2024 do CNJ → Saída: `MANIFESTAR TEMA 1184 STF`
- Entrada: Processo sem nenhuma das situações especiais listadas acima → Saída: `PETICIONAR SUSPENSÃO ART. 40`
