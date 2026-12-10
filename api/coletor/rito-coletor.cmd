<# : Rito Coletor - clique duas vezes para abrir (Windows). Este arquivo e ao mesmo tempo .cmd e PowerShell.
@echo off
chcp 65001 >nul
set "RITO_COLETOR_ARQUIVO=%~f0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "iex ([IO.File]::ReadAllText($env:RITO_COLETOR_ARQUIVO, [Text.Encoding]::UTF8))"
echo.
pause
exit /b
#>

# ============================================================================================================
# Rito Coletor: usa o certificado digital do advogado (A3 no token USB ou A1 instalado no Windows) para consultar
# o MNI do PJe. O Rito monta as consultas e lê as respostas; a chave do certificado nunca sai deste computador.
#
# Como usar: plugue o token, abra este arquivo e deixe a janela aberta. No Rito, aperte "Testar token" ou
# "Coletar agora". Na primeira vez ele pede o código de pareamento (gerado no Rito, em Coletor do token).
# Registro local: %APPDATA%\RitoColetor\coletor.log   ·   Fechar: feche a janela ou Ctrl+C.
# ============================================================================================================
$ErrorActionPreference = 'Stop'
$VERSAO = '1.0.0'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$Host.UI.RawUI.WindowTitle = 'Rito Coletor'

$SERVIDOR = if ($env:RITO_COLETOR_SERVIDOR) { $env:RITO_COLETOR_SERVIDOR } else { '__RITO_SERVIDOR__' }
$SERVIDOR = $SERVIDOR.TrimEnd('/')
$PASTA = if ($env:RITO_COLETOR_PASTA) { $env:RITO_COLETOR_PASTA } else { Join-Path $env:APPDATA 'RitoColetor' }
New-Item -ItemType Directory -Force -Path $PASTA | Out-Null
$CONFIG = Join-Path $PASTA 'config.json'
$LOG = Join-Path $PASTA 'coletor.log'
$UMA_VEZ = $env:RITO_COLETOR_UMA_TAREFA -eq '1'   # testes: sai depois de uma tarefa
$CA_TESTE = $env:RITO_COLETOR_CA_TESTE             # testes: AC fictícia do "tribunal" simulado (libera 127.0.0.1)

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
[Net.ServicePointManager]::Expect100Continue = $false

# ---------- conferência do próprio arquivo ----------
# SHA-256 deste arquivo: aparece na tela (confira com o que o Rito mostra ao baixar) e vai no "olá", para o Rito
# conferir se o arquivo que está rodando é o que ele publicou
$HASH_ARQUIVO = try { (Get-FileHash -LiteralPath $env:RITO_COLETOR_ARQUIVO -Algorithm SHA256).Hash.ToLower() } catch { $null }

# ---------- o que o coletor aceita mandar ao tribunal ----------
# Só a CONSULTA de processo do MNI (nunca ciência de intimação, manifestação ou outra operação), conferida lendo o XML
# de verdade: Envelope SOAP, Header vazio (opcional) e um Body com exatamente um consultarProcesso no namespace do MNI,
# só com os campos da consulta. DTD e entidades externas são recusadas.
$NS_SOAP = 'http://schemas.xmlsoap.org/soap/envelope/'
$NS_MNI = 'http://www.cnj.jus.br/servico-intercomunicacao-2.2.2/'
$NS_TIPOS_MNI = 'http://www.cnj.jus.br/tipos-servico-intercomunicacao-2.2.2'
$CAMPOS_CONSULTA = @('idConsultante', 'senhaConsultante', 'numeroProcesso', 'dataReferencia', 'movimentos', 'incluirCabecalho', 'incluirDocumentos', 'documento')
# lista sempre como lista (o "," impede o PowerShell de desembrulhar a lista de um item só)
function Filhos-Uteis($no) { ,@($no.ChildNodes | Where-Object { $_.NodeType -ne 'Whitespace' -and $_.NodeType -ne 'SignificantWhitespace' -and $_.NodeType -ne 'Comment' }) }
function Envelope-EhSoConsulta([string]$texto) {
  if (-not $texto) { return $false }
  try {
    $cfg = New-Object System.Xml.XmlReaderSettings
    $cfg.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
    $cfg.XmlResolver = $null
    $cfg.IgnoreProcessingInstructions = $true
    $leitor = [System.Xml.XmlReader]::Create((New-Object System.IO.StringReader $texto), $cfg)
    $doc = New-Object System.Xml.XmlDocument
    $doc.XmlResolver = $null
    $doc.Load($leitor)
    $leitor.Close()
  } catch { return $false }
  $raiz = $doc.DocumentElement
  if (-not $raiz -or $raiz.LocalName -ne 'Envelope' -or $raiz.NamespaceURI -ne $NS_SOAP) { return $false }
  $corpos = @()
  foreach ($f in (Filhos-Uteis $raiz)) {
    if ($f.NodeType -ne 'Element' -or $f.NamespaceURI -ne $NS_SOAP) { return $false }
    if ($f.LocalName -eq 'Header') { if ((Filhos-Uteis $f).Count) { return $false } }
    elseif ($f.LocalName -eq 'Body') { $corpos += $f }
    else { return $false }
  }
  if ($corpos.Count -ne 1) { return $false }
  $ops = Filhos-Uteis $corpos[0]
  if ($ops.Count -ne 1 -or $ops[0].NodeType -ne 'Element' -or $ops[0].LocalName -ne 'consultarProcesso' -or $ops[0].NamespaceURI -ne $NS_MNI) { return $false }
  foreach ($c in (Filhos-Uteis $ops[0])) {
    if ($c.NodeType -ne 'Element' -or $c.NamespaceURI -ne $NS_TIPOS_MNI -or $CAMPOS_CONSULTA -notcontains $c.LocalName) { return $false }
    if (@($c.ChildNodes | Where-Object { $_.NodeType -eq 'Element' }).Count) { return $false }
  }
  return $true
}

# ---------- registro ----------
function Escrever([string]$nivel, [string]$msg) {
  $linha = '{0}  {1,-5} {2}' -f (Get-Date -Format 'dd/MM HH:mm:ss'), $nivel.ToUpper(), $msg
  $cor = @{ info = 'Gray'; ok = 'Green'; aviso = 'Yellow'; erro = 'Red' }[$nivel]
  if (-not $cor) { $cor = 'Gray' }
  Write-Host $linha -ForegroundColor $cor
  try {
    if ((Test-Path $LOG) -and (Get-Item $LOG).Length -gt 5MB) { Move-Item -Force $LOG "$LOG.1" }
    Add-Content -Path $LOG -Value $linha -Encoding UTF8
  } catch {}
}

# ---------- TLS de teste (só com a AC fictícia dos testes) ----------
if ($CA_TESTE) {
  Add-Type -TypeDefinition @'
using System;
using System.Net;
using System.Net.Security;
using System.Security.Cryptography.X509Certificates;
public static class RitoTlsTeste {
  public static X509Certificate2 Ca;
  public static bool Validar(object s, X509Certificate c, X509Chain ch, SslPolicyErrors e) {
    if (e == SslPolicyErrors.None) return true;
    if (Ca == null || c == null || (e & SslPolicyErrors.RemoteCertificateNameMismatch) != 0) return false;
    var cadeia = new X509Chain();
    cadeia.ChainPolicy.RevocationMode = X509RevocationMode.NoCheck;
    cadeia.ChainPolicy.VerificationFlags = X509VerificationFlags.AllowUnknownCertificateAuthority;
    cadeia.ChainPolicy.ExtraStore.Add(Ca);
    if (!cadeia.Build(new X509Certificate2(c))) return false;
    var raiz = cadeia.ChainElements[cadeia.ChainElements.Count - 1].Certificate;
    return raiz.Thumbprint == Ca.Thumbprint;
  }
  public static void Ligar(string arquivo) {
    Ca = new X509Certificate2(arquivo);
    ServicePointManager.ServerCertificateValidationCallback = Validar;
  }
}
'@
  [RitoTlsTeste]::Ligar($CA_TESTE)
}

# ---------- configuração (o código de pareamento fica cifrado com a conta do Windows, DPAPI) ----------
function Ler-Config {
  if (Test-Path $CONFIG) { return (Get-Content $CONFIG -Raw -Encoding UTF8 | ConvertFrom-Json) }
  return [pscustomobject]@{ servidor = $SERVIDOR; token = $null; impressao = $null }
}
function Salvar-Config($c) { $c | ConvertTo-Json | Set-Content -Path $CONFIG -Encoding UTF8 }
function Proteger([string]$t) { ConvertTo-SecureString $t -AsPlainText -Force | ConvertFrom-SecureString }
function Abrir([string]$t) {
  $s = ConvertTo-SecureString $t
  $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($p) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }
}

# ---------- conversa com o Rito ----------
$script:TOKEN = $null
function Rito([string]$metodo, [string]$rota, $dados = $null) {
  $req = [Net.HttpWebRequest]::Create("$SERVIDOR$rota")
  $req.AllowAutoRedirect = $false   # o token do coletor não vai para outro endereço
  $req.Method = $metodo
  $req.Timeout = 60000
  $req.ReadWriteTimeout = 120000
  $req.UserAgent = "RitoColetor/$VERSAO"
  $req.Headers.Add('Authorization', "Bearer $script:TOKEN")
  if ($null -ne $dados) {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($dados | ConvertTo-Json -Depth 8 -Compress))
    $req.ContentType = 'application/json; charset=utf-8'
    $req.ContentLength = $bytes.Length
    $s = $req.GetRequestStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
  }
  try { $resp = $req.GetResponse() } catch {
    $ex = $_.Exception; while ($ex.InnerException -and -not ($ex -is [Net.WebException])) { $ex = $ex.InnerException }
    if (-not ($ex -is [Net.WebException]) -or -not $ex.Response) { throw "Sem conexão com o Rito ($SERVIDOR): $($ex.Message)" }
    $resp = $ex.Response
  }
  $leitor = New-Object IO.StreamReader($resp.GetResponseStream(), [Text.Encoding]::UTF8)
  $texto = $leitor.ReadToEnd(); $leitor.Close()
  $status = [int]$resp.StatusCode; $resp.Close()
  $json = $null; if ($texto) { try { $json = $texto | ConvertFrom-Json } catch {} }
  if ($status -ge 400) {
    $e = New-Object Exception($(if ($json.erro) { $json.erro } else { "Rito respondeu HTTP $status" }))
    $e.Data['status'] = $status
    throw $e
  }
  return $json
}

# ---------- certificado ----------
function Cpf-Do-Certificado($cert) {
  if ($cert.Subject -match 'CN=[^,]*:(\d{11})') { return $Matches[1] }
  # ICP-Brasil: SAN otherName 2.16.76.1.3.1 = nascimento (8) + CPF (11) + ...
  foreach ($ext in $cert.Extensions) {
    if ($ext.Oid.Value -ne '2.5.29.17') { continue }
    $raw = [Text.Encoding]::ASCII.GetString($ext.RawData)
    $oid = [Text.Encoding]::ASCII.GetString([byte[]](0x06, 0x05, 0x60, 0x4C, 0x01, 0x03, 0x01))
    $i = $raw.IndexOf($oid)
    if ($i -ge 0 -and $raw.Substring($i) -match '(\d{19,})') { return $Matches[1].Substring(8, 11) }
  }
  return $null
}
function Descrever($cert, [string]$origem) {
  if (-not $cert) { return $null }
  $cn = if ($cert.Subject -match 'CN=([^,]+)') { $Matches[1] } else { $cert.Subject }
  $em = if ($cert.Issuer -match 'CN=([^,]+)') { $Matches[1] } else { $cert.Issuer }
  return [ordered]@{
    titular = ($cn -split ':')[0]; cpf = (Cpf-Do-Certificado $cert); emissor = $em
    valido_ate = $cert.NotAfter.ToString('yyyy-MM-ddTHH:mm:ss'); impressao = $cert.Thumbprint
    icp_brasil = ($cert.Issuer -match 'ICP-Brasil' -or $cert.Subject -match 'ICP-Brasil'); origem = $origem
  }
}
function Certificados-Do-Windows {
  @(Get-ChildItem Cert:\CurrentUser\My | Where-Object {
    $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) -and
    (-not $_.EnhancedKeyUsageList -or @($_.EnhancedKeyUsageList | Where-Object { $_.ObjectId -eq '1.3.6.1.5.5.7.3.2' }).Count -gt 0)
  } | Sort-Object @{ Expression = { $_.Issuer -match 'ICP-Brasil' }; Descending = $true }, NotAfter -Descending)
}
$script:ORIGEM = 'windows'
function Escolher-Certificado($cfg, [switch]$perguntar) {
  if ($env:RITO_COLETOR_PFX) {
    # A1 em arquivo (.pfx): carregado uma vez só (a senha não é pedida de novo a cada tarefa). O SChannel do Windows
    # precisa da chave num contêiner do perfil enquanto o programa roda; ao fechar, Limpar-Pfx apaga esse contêiner.
    $script:ORIGEM = 'arquivo'
    if ($script:PFX) { return $script:PFX }
    $senha = $env:RITO_COLETOR_PFX_SENHA
    if (-not $senha) { $senha = Abrir (Read-Host 'Senha do certificado (.pfx)' -AsSecureString | ConvertFrom-SecureString) }
    $script:PFX = New-Object Security.Cryptography.X509Certificates.X509Certificate2($env:RITO_COLETOR_PFX, $senha,
      [Security.Cryptography.X509Certificates.X509KeyStorageFlags]'UserKeySet, PersistKeySet')
    return $script:PFX
  }
  $script:ORIGEM = 'windows'
  $lista = @(Certificados-Do-Windows)
  $sumiu = $false
  if ($cfg.impressao) {
    $salvo = $lista | Where-Object { $_.Thumbprint -eq $cfg.impressao } | Select-Object -First 1
    if ($salvo) { return $salvo }
    # o certificado escolhido pelo advogado não está aqui (token desplugado): NUNCA troca sozinho. Sem pergunta, não usa
    # nenhum; com pergunta (na abertura), só troca se o advogado escolher.
    if (-not $perguntar) { return $null }
    $sumiu = $true
  }
  # sem pergunta (tarefa em segundo plano) nunca adota certificado novo: só na abertura, com o advogado olhando
  if ($lista.Count -eq 0 -or -not $perguntar) { return $null }
  # primeira vez na abertura, um certificado só e da ICP-Brasil: adota e avisa qual pegou
  if (-not $sumiu -and $lista.Count -eq 1 -and $lista[0].Issuer -match 'ICP-Brasil') {
    $c = $lista[0]
    $d = Descrever $c 'windows'
    Escrever 'info' "Certificado adotado: $($d.titular) - $($d.emissor) (até $($d.valido_ate.Substring(0, 10)))."
  } else {
    Write-Host ''
    if ($sumiu) { Write-Host 'O certificado usado antes não está neste computador agora (token desplugado?).' -ForegroundColor Yellow }
    Write-Host 'Certificados encontrados neste computador:'
    for ($i = 0; $i -lt $lista.Count; $i++) { $d = Descrever $lista[$i] 'windows'; Write-Host ("  [{0}] {1} - {2} (até {3})" -f ($i + 1), $d.titular, $d.emissor, $d.valido_ate.Substring(0, 10)) }
    Write-Host '  [0] Nenhum destes: vou plugar o token'
    do { $n = Read-Host 'Qual usar? (número)' } until ($n -match '^\d{1,3}$' -and [int]$n -le $lista.Count)
    if ([int]$n -eq 0) { return $null }
    $c = $lista[[int]$n - 1]
  }
  $cfg.impressao = $c.Thumbprint; Salvar-Config $cfg
  return $c
}

# ---------- MNI ----------
function Validar-Endpoint([string]$url) {
  $u = [Uri]$url
  if ($u.Scheme -ne 'https') { throw 'Endereço do MNI precisa ser https.' }
  if (-not ($u.Host.EndsWith('.jus.br') -or ($CA_TESTE -and $u.Host -eq '127.0.0.1'))) { throw "Endereço fora de tribunal (.jus.br): $($u.Host)" }
}
function Chamar([string]$url, [string]$metodo, $cert, [string]$corpo = $null, [string]$acao = $null) {
  Validar-Endpoint $url
  $req = [Net.HttpWebRequest]::Create($url)
  # sem seguir redirecionamento: o certificado e a senha do PJe nunca vão para fora do tribunal validado
  $req.AllowAutoRedirect = $false
  $req.Method = $metodo
  $req.Timeout = 90000
  $req.ReadWriteTimeout = 120000
  $req.UserAgent = "RitoColetor/$VERSAO"
  if ($cert) { [void]$req.ClientCertificates.Add($cert) }
  if ($corpo) {
    $bytes = [Text.Encoding]::UTF8.GetBytes($corpo)
    $req.ContentType = 'text/xml; charset=utf-8'
    $req.Headers.Add('SOAPAction', '"' + $acao + '"')
    $req.ContentLength = $bytes.Length
    $s = $req.GetRequestStream(); $s.Write($bytes, 0, $bytes.Length); $s.Close()
  }
  try { $resp = $req.GetResponse() } catch {
    $ex = $_.Exception; while ($ex.InnerException -and -not ($ex -is [Net.WebException])) { $ex = $ex.InnerException }
    if (-not ($ex -is [Net.WebException]) -or -not $ex.Response) {
      $m = $ex.Message; $in = $ex.InnerException; while ($in) { $m = "$m / $($in.Message)"; $in = $in.InnerException }
      throw $m
    }
    $resp = $ex.Response
  }
  $ms = New-Object IO.MemoryStream
  $resp.GetResponseStream().CopyTo($ms)
  $r = @{ status = [int]$resp.StatusCode; tipo = $resp.ContentType; bytes = $ms.ToArray() }
  $resp.Close()
  return $r
}
function Explicar-Falha([string]$m) {
  if ($m -match 'SSL|TLS|secure channel|canal seguro|autentica') { return "Falha no aperto de mão seguro com o tribunal (token sem PIN, PIN cancelado ou certificado recusado): $m" }
  return $m
}

# ---------- tarefas ----------
function Log-Rito($tarefa, [string]$nivel, [string]$msg) {
  Escrever $nivel $msg
  try { $r = Rito 'POST' "/api/coletor/agente/coletas/$($tarefa.id)/log" @{ nivel = $nivel; mensagem = $msg }; return $r.continuar } catch { return $true }
}

function Testar($tarefa, $endpoints, $cfg) {
  $ok = $true
  $cert = Escolher-Certificado $cfg
  if (-not $cert) {
    Log-Rito $tarefa 'erro' 'Certificado indisponível. Plugue o token escolhido (ou instale o A1) e confira se o programa do token está instalado. Para usar outro certificado, feche e abra o Rito Coletor.' | Out-Null
    Rito 'POST' "/api/coletor/agente/coletas/$($tarefa.id)/fim" @{ erro = 'O certificado escolhido não está disponível neste computador.' } | Out-Null
    return
  }
  $d = Descrever $cert $script:ORIGEM
  Log-Rito $tarefa 'ok' ("1/3 Certificado: {0} (CPF {1}), emitido por {2}, válido até {3}{4}." -f $d.titular, $(if ($d.cpf) { '•••.•••.' + $d.cpf.Substring(6, 3) + '-' + $d.cpf.Substring(9) } else { 'não identificado' }), $d.emissor, $d.valido_ate.Substring(0, 10), $(if ($d.icp_brasil) { ', ICP-Brasil' } else { ', fora da ICP-Brasil' })) | Out-Null
  if ($cert.NotAfter -lt (Get-Date).AddDays(30)) { Log-Rito $tarefa 'aviso' "O certificado vence em $([int]($cert.NotAfter - (Get-Date)).TotalDays) dias." | Out-Null }

  # 2) a chave responde (pode pedir o PIN do token)
  try {
    $dados = [Text.Encoding]::UTF8.GetBytes("rito-coletor-teste-$([Guid]::NewGuid())")
    $rsa = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($cert)
    if ($rsa) {
      $ass = $rsa.SignData($dados, [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
      $valida = [Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPublicKey($cert).VerifyData($dados, $ass, [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
    } else {
      $ec = [Security.Cryptography.X509Certificates.ECDsaCertificateExtensions]::GetECDsaPrivateKey($cert)
      $ass = $ec.SignData($dados, [Security.Cryptography.HashAlgorithmName]::SHA256)
      $valida = [Security.Cryptography.X509Certificates.ECDsaCertificateExtensions]::GetECDsaPublicKey($cert).VerifyData($dados, $ass, [Security.Cryptography.HashAlgorithmName]::SHA256)
    }
    if (-not $valida) { throw 'assinatura não confere' }
    $hw = $null; try { $hw = $cert.PrivateKey.CspKeyContainerInfo.HardwareDevice } catch {}
    Log-Rito $tarefa 'ok' ("2/3 Chave do certificado respondeu (assinatura de teste conferida){0}." -f $(if ($hw) { ', chave no token (hardware)' } elseif ($script:ORIGEM -eq 'arquivo') { ', A1 em arquivo' } else { '' })) | Out-Null
  } catch {
    $ok = $false
    Log-Rito $tarefa 'erro' "2/3 A chave não respondeu: $($_.Exception.Message) (token desplugado, PIN errado/cancelado ou programa do token ausente)." | Out-Null
  }

  # 3) conexão com cada tribunal configurado, com o certificado
  if (-not $endpoints -or @($endpoints).Count -eq 0) {
    Log-Rito $tarefa 'aviso' '3/3 Nenhum tribunal configurado no Rito: cadastre o endereço do MNI para testar a conexão.' | Out-Null
  }
  foreach ($e in @($endpoints)) {
    if (-not $e) { continue }
    $t0 = Get-Date
    try {
      $url = if ($e.endpoint -match '\?') { $e.endpoint } else { "$($e.endpoint)?wsdl" }
      $r = Chamar $url 'GET' $cert
      $ms = [int]((Get-Date) - $t0).TotalMilliseconds
      $txt = [Text.Encoding]::UTF8.GetString($r.bytes, 0, [Math]::Min($r.bytes.Length, 20000))
      if ($r.status -lt 400 -and $txt -match 'definitions') {
        Log-Rito $tarefa 'ok' ("3/3 {0}: conexão com certificado ok, serviço MNI respondeu ({1} ms)." -f $e.tribunal.ToUpper(), $ms) | Out-Null
      } elseif ($r.status -lt 400) {
        Log-Rito $tarefa 'aviso' ("3/3 {0}: conexão ok (HTTP {1}, {2} ms), mas a resposta não parece o WSDL do MNI. Confira o endereço." -f $e.tribunal.ToUpper(), $r.status, $ms) | Out-Null
      } else {
        $ok = $false
        Log-Rito $tarefa 'erro' ("3/3 {0}: o tribunal respondeu HTTP {1}{2}." -f $e.tribunal.ToUpper(), $r.status, $(if ($r.status -in 401, 403) { ' (acesso recusado com este certificado)' } else { '' })) | Out-Null
      }
    } catch {
      $ok = $false
      Log-Rito $tarefa 'erro' ("3/3 {0}: {1}" -f $e.tribunal.ToUpper(), (Explicar-Falha "$($_.Exception.Message)")) | Out-Null
    }
  }
  $resumo = if ($ok) { "Token ok: $($d.titular), válido até $($d.valido_ate.Substring(0, 10))." } else { 'Teste com falhas: veja o registro.' }
  Rito 'POST' "/api/coletor/agente/coletas/$($tarefa.id)/fim" @{ resumo = $resumo; erro = $(if ($ok) { $null } else { 'Teste com falhas: veja o registro.' }) } | Out-Null
  Escrever $(if ($ok) { 'ok' } else { 'erro' }) $resumo
}

function Coletar($pedido, $cfg) {
  $tarefa = $pedido.tarefa
  $cert = Escolher-Certificado $cfg
  if (-not $cert) {
    Log-Rito $tarefa 'erro' 'Certificado indisponível: plugue o token escolhido. Para usar outro, feche e abra o Rito Coletor.' | Out-Null
    Rito 'POST' "/api/coletor/agente/coletas/$($tarefa.id)/fim" @{ erro = 'O certificado escolhido não está disponível neste computador.' } | Out-Null
    return
  }
  $itens = @($pedido.itens)
  Escrever 'info' "Coleta $($tarefa.id): $($itens.Count) processo(s)."
  $seguidas = 0; $n = 0
  foreach ($it in $itens) {
    if (-not $it) { continue }
    $n++
    $t0 = Get-Date
    $envio = @{ item_id = $it.id }
    try {
      # o coletor só faz CONSULTA de processo (nunca registra ciência de intimação nem protocola), mesmo que o
      # servidor peça outra coisa
      if ($pedido.soap_action -ne 'http://www.cnj.jus.br/servico-intercomunicacao-2.2.2/consultarProcesso' -or -not (Envelope-EhSoConsulta $it.envelope)) {
        throw 'Pedido recusado: o Rito Coletor só consulta processos.'
      }
      $r = Chamar $it.endpoint 'POST' $cert $it.envelope $pedido.soap_action
      if ($r.status -ge 300 -and $r.status -lt 400) { throw "O tribunal redirecionou para outro endereço (HTTP $($r.status)); por segurança, o coletor não segue." }
      $envio.http_status = $r.status; $envio.content_type = $r.tipo; $envio.resposta_base64 = [Convert]::ToBase64String($r.bytes)
      $seguidas = 0
    } catch {
      $envio.erro = Explicar-Falha "$($_.Exception.Message)"
      $seguidas++
    }
    $envio.duracao_ms = [int]((Get-Date) - $t0).TotalMilliseconds
    try {
      $res = Rito 'POST' "/api/coletor/agente/coletas/$($tarefa.id)/item" $envio
      if ($res.ok) { Escrever 'ok' "[$n/$($itens.Count)] $($it.processo): atualizado." } else { Escrever 'erro' "[$n/$($itens.Count)] $($it.processo): $($res.erro)" }
    } catch {
      if ($_.Exception.Data['status'] -eq 409) { Escrever 'aviso' "Coleta encerrada no Rito: $($_.Exception.Message)"; return }
      Escrever 'erro' "[$n/$($itens.Count)] $($it.processo): não consegui avisar o Rito: $($_.Exception.Message)"
    }
    # 3 falhas de conexão seguidas: token provavelmente desplugado ou PIN cancelado; para e avisa
    if ($seguidas -ge 3) {
      Rito 'POST' "/api/coletor/agente/coletas/$($tarefa.id)/fim" @{ erro = 'Três falhas de conexão seguidas (token desplugado, PIN cancelado ou tribunal fora do ar).' } | Out-Null
      Escrever 'erro' 'Coleta interrompida: três falhas de conexão seguidas.'
      return
    }
    Start-Sleep -Milliseconds 400   # sem pressa: não sobrecarrega o tribunal
  }
  Rito 'POST' "/api/coletor/agente/coletas/$($tarefa.id)/fim" @{} | Out-Null
  Escrever 'ok' "Coleta $($tarefa.id) terminada."
}

# ---------- início ----------
Write-Host ''
Write-Host "  Rito Coletor $VERSAO  ·  $SERVIDOR" -ForegroundColor Cyan
Write-Host '  Deixe esta janela aberta enquanto usa "Testar token" ou "Coletar" no Rito.' -ForegroundColor DarkGray
Write-Host ''
if ($SERVIDOR -notmatch '^https?://') { Escrever 'erro' 'Baixe o Rito Coletor pelo Rito (Coletor do token) para ele saber o endereço do servidor.'; return }
# o código de pareamento e a senha do PJe não trafegam sem criptografia (http só no próprio computador)
if ($SERVIDOR -match '^http://' -and $SERVIDOR -notmatch '^http://(localhost|127\.0\.0\.1)(:\d+)?$') { Escrever 'erro' 'O endereço do Rito precisa ser https://. Baixe o Rito Coletor de novo pelo Rito.'; return }
# ao fechar, apaga o contêiner da chave do A1 em arquivo (se foi usado)
function Limpar-Pfx { if ($script:PFX) { try { $script:PFX.PrivateKey.PersistKeyInCsp = $false; $script:PFX.PrivateKey.Clear() } catch {} } }
Register-EngineEvent PowerShell.Exiting -Action { Limpar-Pfx } | Out-Null
$cfg = Ler-Config
if ($cfg.servidor -ne $SERVIDOR) { $cfg = [pscustomobject]@{ servidor = $SERVIDOR; token = $null; impressao = $null } }

while ($true) {
  if (-not $cfg.token) {
    $codigo = $env:RITO_COLETOR_CODIGO
    if (-not $codigo) { $codigo = (Read-Host 'Cole o código de pareamento (Rito > Coletor do token > Parear este computador)').Trim() }
    if ($codigo -notmatch '^ritopat_\d+_[A-Za-z0-9_-]{20,100}$') { Escrever 'erro' 'Código inválido.'; if ($env:RITO_COLETOR_CODIGO) { return } else { continue } }
    $cfg.token = Proteger $codigo; Salvar-Config $cfg
  }
  $script:TOKEN = Abrir $cfg.token
  $cert = Escolher-Certificado $cfg -perguntar
  if (-not $cert) { Escrever 'aviso' 'Nenhum certificado encontrado agora. Plugue o token; o teste vai procurar de novo.' }
  try {
    $ola = Rito 'POST' '/api/coletor/agente/ola' @{ maquina = $env:COMPUTERNAME; versao = $VERSAO; sha256 = $HASH_ARQUIVO; certificado = (Descrever $cert $script:ORIGEM) }
    Escrever 'ok' "Conectado como $($ola.usuario) ($($ola.escritorio)). Aguardando pedidos do Rito..."
    if ($HASH_ARQUIVO) { Escrever 'info' "SHA-256 deste arquivo: $($HASH_ARQUIVO.ToUpper()) (o mesmo que o Rito mostrou ao baixar)" }
    if ($ola.arquivo_confere -eq $false) { Escrever 'erro' 'ATENÇÃO: este arquivo do Rito Coletor não é o que o Rito publicou (SHA-256 diferente). Feche esta janela, apague o arquivo e baixe de novo pelo Rito.' }
    if ($ola.versao_atual -and $ola.versao_atual -ne $VERSAO) { Escrever 'aviso' "Há uma versão nova do Rito Coletor ($($ola.versao_atual)). Baixe de novo pelo Rito." }
    break
  } catch {
    if ($_.Exception.Data['status'] -eq 401) { Escrever 'erro' 'Pareamento recusado (código revogado ou vencido). Gere um novo no Rito.'; $cfg.token = $null; Salvar-Config $cfg; if ($env:RITO_COLETOR_CODIGO) { return }; continue }
    Escrever 'erro' $_.Exception.Message; Start-Sleep -Seconds 10
  }
}

$ultimoOla = Get-Date
while ($true) {
  try {
    if (((Get-Date) - $ultimoOla).TotalMinutes -ge 5) {
      $cert = Escolher-Certificado $cfg
      Rito 'POST' '/api/coletor/agente/ola' @{ maquina = $env:COMPUTERNAME; versao = $VERSAO; sha256 = $HASH_ARQUIVO; certificado = (Descrever $cert $script:ORIGEM) } | Out-Null
      $ultimoOla = Get-Date
    }
    $p = Rito 'POST' '/api/coletor/agente/proxima' @{}
    if ($p.tarefa) {
      Escrever 'info' "Pedido $($p.tarefa.id): $(if ($p.tarefa.tipo -eq 'teste') { 'teste do token' } else { 'coleta' })."
      if ($p.tarefa.tipo -eq 'teste') { Testar $p.tarefa $p.endpoints $cfg } else { Coletar $p $cfg }
      if ($UMA_VEZ) { return }
    }
  } catch {
    if ($_.Exception.Data['status'] -eq 401) { Escrever 'erro' 'Este computador foi removido no Rito. Feche e pareie de novo.'; $cfg.token = $null; Salvar-Config $cfg; return }
    Escrever 'aviso' $_.Exception.Message
    Start-Sleep -Seconds 7
  }
  Start-Sleep -Seconds 3
}
