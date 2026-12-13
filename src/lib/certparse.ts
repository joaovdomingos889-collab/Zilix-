/**
 * Leitura de metadados de certificado ICP-Brasil (RF-06).
 *
 * REGRA DE SEGURANÇA MAIS IMPORTANTE DO SISTEMA (RNF-06):
 * o arquivo chega como Buffer em memória, é lido aqui e descartado.
 * Nada é gravado em disco; a senha do .pfx é usada só para abrir o arquivo
 * e nunca é armazenada, registrada em log nem devolvida (RN-12).
 */
import forge from 'node-forge';
import { soDigitos } from './cnpj';

export type MetadadosCertificado = {
  titular: string;
  cnpjTitular: string | null;
  acEmissora: string;
  numeroSerie: string;
  emissao: string;   // YYYY-MM-DD
  validade: string;  // YYYY-MM-DD
  tipoSugerido: 'A1' | null;
};

export class LeituraCertificadoError extends Error {}

const OID_CNPJ = '2.16.76.1.3.3'; // ICP-Brasil: CNPJ da pessoa jurídica titular

function dataSP(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
}

function attr(cert: forge.pki.Certificate, where: 'subject' | 'issuer', short: string) {
  const a = cert[where].getField(short);
  return a ? String(a.value) : null;
}

/** Procura o CNPJ no otherName 2.16.76.1.3.3 da extensão subjectAltName. */
function cnpjDoSan(cert: forge.pki.Certificate): string | null {
  const ext: any = cert.getExtension('subjectAltName');
  if (!ext?.value) return null;
  try {
    const asn1 = forge.asn1.fromDer(ext.value);
    for (const gn of asn1.value as forge.asn1.Asn1[]) {
      if (gn.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && gn.type === 0) {
        const parts = gn.value as forge.asn1.Asn1[];
        const oid = forge.asn1.derToOid(parts[0].value as string);
        if (oid === OID_CNPJ) {
          // [0] EXPLICIT -> OCTET STRING ou PrintableString
          let v: any = parts[1];
          while (Array.isArray(v?.value)) v = v.value[0];
          const digits = soDigitos(String(v?.value ?? ''));
          if (digits.length >= 14) return digits.slice(0, 14);
        }
      }
    }
  } catch {
    /* extensão fora do padrão: segue para o CN */
  }
  return null;
}

function extrai(cert: forge.pki.Certificate, tipo: 'A1' | null): MetadadosCertificado {
  const cn = attr(cert, 'subject', 'CN') ?? '';
  // e-CNPJ ICP-Brasil: CN = "RAZAO SOCIAL:12345678000199"
  const [nome, cnpjCn] = cn.includes(':') ? [cn.slice(0, cn.lastIndexOf(':')), cn.slice(cn.lastIndexOf(':') + 1)] : [cn, ''];
  const cnpj = cnpjDoSan(cert) ?? (soDigitos(cnpjCn).length === 14 ? soDigitos(cnpjCn) : null);
  return {
    titular: nome.trim() || cn,
    cnpjTitular: cnpj,
    acEmissora: attr(cert, 'issuer', 'CN') ?? attr(cert, 'issuer', 'O') ?? 'Não identificada',
    numeroSerie: cert.serialNumber.toUpperCase(),
    emissao: dataSP(cert.validity.notBefore),
    validade: dataSP(cert.validity.notAfter),
    tipoSugerido: tipo,
  };
}

/** Escolhe o certificado do titular (não-AC) dentre os do arquivo. */
function certificadoFinal(certs: forge.pki.Certificate[]): forge.pki.Certificate {
  const naoAc = certs.filter((c) => {
    const bc: any = c.getExtension('basicConstraints');
    return !bc?.cA;
  });
  const lista = naoAc.length ? naoAc : certs;
  return lista.sort((a, b) => b.validity.notAfter.getTime() - a.validity.notAfter.getTime())[0];
}

export function lerCertificado(buf: Buffer, nomeArquivo: string, senha?: string): MetadadosCertificado {
  const nome = nomeArquivo.toLowerCase();
  try {
    if (nome.endsWith('.pfx') || nome.endsWith('.p12')) {
      if (!senha) throw new LeituraCertificadoError('Informe a senha do arquivo .pfx para ler os dados. Ela não é guardada.');
      const der = forge.util.createBuffer(buf.toString('binary'));
      const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), senha);
      const bags = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [];
      const certs = bags.map((b) => b.cert).filter(Boolean) as forge.pki.Certificate[];
      if (!certs.length) throw new LeituraCertificadoError('Nenhum certificado encontrado no arquivo.');
      return extrai(certificadoFinal(certs), 'A1');
    }
    // .cer / .crt: PEM ou DER
    const txt = buf.toString('latin1');
    const cert = txt.includes('-----BEGIN CERTIFICATE-----')
      ? forge.pki.certificateFromPem(txt)
      : forge.pki.certificateFromAsn1(forge.asn1.fromDer(forge.util.createBuffer(buf.toString('binary'))));
    return extrai(cert, null);
  } catch (e: any) {
    if (e instanceof LeituraCertificadoError) throw e;
    const msg = String(e?.message ?? '');
    if (/password|mac|decrypt|Invalid/i.test(msg) && nome.match(/\.(pfx|p12)$/))
      throw new LeituraCertificadoError('Senha incorreta ou arquivo .pfx corrompido.');
    throw new LeituraCertificadoError('Arquivo não reconhecido como certificado digital (.pfx, .p12, .cer ou .crt).');
  } finally {
    buf.fill(0); // apaga o conteúdo da memória assim que lido
  }
}
