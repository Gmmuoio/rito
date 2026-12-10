// Resposta FICTÍCIA no formato do XSD intercomunicacao-2.2.2 (dados de exemplo, nenhum dado real).
// resposta no formato do XSD intercomunicacao-2.2.2 (prefixos como o PJe costuma mandar)
export const RESPOSTA_MNI = (numero = '00008323520184013202') => `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>
<ns4:consultarProcessoResposta xmlns:ns2="http://www.cnj.jus.br/intercomunicacao-2.2.2" xmlns:ns4="http://www.cnj.jus.br/servico-intercomunicacao-2.2.2/">
<sucesso>true</sucesso><mensagem>Processo consultado com sucesso</mensagem>
<processo>
  <ns2:dadosBasicos numero="${numero}" classeProcessual="436" codigoLocalidade="3202" competencia="28" nivelSigilo="0" dataAjuizamento="20180305103000">
    <ns2:polo polo="AT"><ns2:parte><ns2:pessoa nome="PARTE EXEMPLO A" numeroDocumentoPrincipal="529.982.247-25" tipoPessoa="fisica"/>
      <ns2:advogado nome="ADVOGADA EXEMPLO" inscricao="SP123456" intimacao="true" tipoRepresentante="A"/></ns2:parte></ns2:polo>
    <ns2:polo polo="PA"><ns2:parte><ns2:pessoa nome="EMPRESA EXEMPLO &amp; CIA LTDA" numeroDocumentoPrincipal="11.222.333/0001-81" tipoPessoa="juridica"/></ns2:parte></ns2:polo>
    <ns2:assunto principal="true"><ns2:codigoNacional>6177</ns2:codigoNacional></ns2:assunto>
    <ns2:valorCausa>12345.67</ns2:valorCausa>
    <ns2:orgaoJulgador codigoOrgao="3202" nomeOrgao="Juizado Especial Federal Exemplo" instancia="ORIG" codigoMunicipioIBGE="1304203"/>
  </ns2:dadosBasicos>
  <ns2:movimento dataHora="20181010143000"><ns2:movimentoNacional codigoNacional="51"/><ns2:complemento>Conclusos</ns2:complemento></ns2:movimento>
  <ns2:documento idDocumento="1001" tipoDocumento="57" descricao="Petição inicial" dataHora="20180305103000" mimetype="application/pdf" nivelSigilo="0">
    <ns2:documentoVinculado idDocumento="1002" tipoDocumento="4050" descricao="Procuração" dataHora="20180305103100" mimetype="application/pdf"/>
  </ns2:documento>
</processo>
</ns4:consultarProcessoResposta></soap:Body></soap:Envelope>`;

