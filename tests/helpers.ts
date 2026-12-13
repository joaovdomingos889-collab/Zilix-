import forge from 'node-forge';
import { Client } from 'pg';
import { resetBanco, seedBase } from '../scripts/seed-base';

export const URL_TESTE = process.env.DATABASE_URL!;

export async function prepararBanco() {
  await resetBanco(URL_TESTE);
  const c = new Client({ connectionString: URL_TESTE });
  await c.connect();
  await seedBase(c);
  await c.query(`insert into cert_empresa(id, razao_social, cnpj, tipo, unidade) values
                   (1,'Serbom Armazéns Gerais LTDA','11222333000181','MATRIZ','Ceagesp');
                 insert into cert_empresa(id, razao_social, cnpj, tipo, matriz_id, unidade) values
                   (2,'Serbom Filial VSA','11222333000262','FILIAL',1,'Anhanguera/VSA');
                 select setval('cert_empresa_id_seq', 10);`);
  await c.end();
}

/** Gera um .pfx de teste no formato ICP-Brasil (CN "RAZAO:CNPJ" + otherName 2.16.76.1.3.3). */
export function gerarPfx(o: { razao: string; cnpj: string; serial: string; inicio: Date; fim: Date; senha: string }): Buffer {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = o.serial;
  cert.validity.notBefore = o.inicio;
  cert.validity.notAfter = o.fim;
  cert.setSubject([{ name: 'commonName', value: `${o.razao}:${o.cnpj}` }, { name: 'countryName', value: 'BR' }]);
  cert.setIssuer([{ name: 'commonName', value: 'AC TESTE SERBOM v5' }, { name: 'organizationName', value: 'ICP-Brasil' }]);
  const otherName = forge.asn1.create(forge.asn1.Class.CONTEXT_SPECIFIC, 0, true, [
    forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.OID, false, forge.asn1.oidToDer('2.16.76.1.3.3').getBytes()),
    forge.asn1.create(forge.asn1.Class.CONTEXT_SPECIFIC, 0, true, [
      forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.OCTETSTRING, false, o.cnpj),
    ]),
  ]);
  const san = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SEQUENCE, true, [otherName]);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { id: '2.5.29.17', critical: false, value: forge.asn1.toDer(san).getBytes() },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], o.senha, { algorithm: '3des' });
  return Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary');
}

export const dia = (offset: number) => {
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const d = new Date(`${hoje}T15:00:00Z`); d.setUTCDate(d.getUTCDate() + offset); return d;
};
