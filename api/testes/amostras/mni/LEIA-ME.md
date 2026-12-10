# Certificados FICTÍCIOS (só para os testes)

Gerados com OpenSSL por uma "AC Fictícia de Teste do Rito", que não vale em lugar nenhum. Servem para o PJe simulado
dos testes exigir TLS com certificado do cliente, como alguns tribunais fazem no MNI.

- `ac.crt`: a AC fictícia (só o certificado público)
- `advogada-teste.pfx`: o "A1" da advogada fictícia (CPF de exemplo 529.982.247-25). Senha: `senha-teste`
- `certificado-em-memoria.js`: gera na hora, a cada execução, o certificado e a chave do "tribunal" simulado
  (127.0.0.1/localhost) e certificados com o CPF no subjectAltName do ICP-Brasil (OID 2.16.76.1.3.1). Assim nenhuma
  chave privada de servidor fica no repositório (scanner de segredo não acusa nada).

Nunca use estes arquivos fora dos testes. Certificado de verdade não entra no repositório.
