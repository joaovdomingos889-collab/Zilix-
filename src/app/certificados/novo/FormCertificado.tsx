'use client';
import { useState } from 'react';

type Props = {
  acao: (f: FormData) => void;
  d: Record<string, string>;
  empresas: { id: number; razao_social: string; cnpj: string }[];
  pessoas: { id: number; nome: string }[];
  substitui?: { id: number; titular: string; numero_serie: string } | null;
};

/** RF-05: campos condicionais por tipo (mídia só para A3; provedor só para nuvem). */
export default function FormCertificado({ acao, d, empresas, pessoas, substitui }: Props) {
  const [tipo, setTipo] = useState(d.tipo || 'A1');
  const lido = d.lido === '1';
  return (
    <form action={acao} className="card">
      {substitui && <input type="hidden" name="substitui_id" value={substitui.id} />}
      <h2>{lido ? '2. Confira os dados lidos do arquivo' : 'Dados do certificado'}</h2>
      {lido && <div className="aviso-box">Dados lidos do arquivo. Confira e confirme. O arquivo não foi guardado.</div>}
      <div className="campos">
        <label>Tipo
          <select name="tipo" value={tipo} onChange={(e) => setTipo(e.target.value)} required>
            <option value="A1">A1 — arquivo instalado no computador</option>
            <option value="A3">A3 — token USB ou cartão</option>
            <option value="NUVEM">Nuvem — chave em HSM do provedor</option>
          </select></label>
        <label>Empresa do Grupo
          <select name="empresa_id" defaultValue={d.empresa_id ?? ''} required>
            <option value="">Selecione…</option>
            {empresas.map((e) => <option key={e.id} value={e.id}>{e.razao_social}</option>)}
          </select></label>
        <label>Titular (como consta no certificado)<input name="titular" defaultValue={d.titular} required /></label>
        <label>CNPJ do titular<input name="cnpj_titular" defaultValue={d.cnpj_titular} inputMode="numeric" /></label>
        <label>Autoridade Certificadora<input name="ac_emissora" defaultValue={d.ac_emissora} required list="acs" /></label>
        <label>Número de série<input name="numero_serie" defaultValue={d.numero_serie} required /></label>
        <label>Emissão<input type="date" name="emissao" defaultValue={d.emissao} /></label>
        <label>Validade<input type="date" name="validade" defaultValue={d.validade} required /></label>
        <label>Finalidade
          <select name="finalidade" defaultValue={d.finalidade || 'e-CNPJ'}><option>e-CNPJ</option><option>NF-e</option><option>Outra</option></select></label>
        <label>Custo de aquisição (R$)<input name="custo" defaultValue={d.custo} inputMode="decimal" /></label>
      </div>
      {tipo === 'A3' && (
        <>
          <h2 style={{ marginTop: 18 }}>Mídia física</h2>
          <div className="campos">
            <label>Tipo de mídia<select name="midia_tipo" defaultValue={d.midia_tipo || 'TOKEN'}><option value="TOKEN">Token USB</option><option value="SMARTCARD">Cartão (smartcard)</option></select></label>
            <label>Fabricante<input name="midia_fabricante" defaultValue={d.midia_fabricante} /></label>
            <label>Modelo<input name="midia_modelo" defaultValue={d.midia_modelo} /></label>
            <label>Número de série da mídia<input name="midia_serie" defaultValue={d.midia_serie} required /></label>
          </div>
        </>
      )}
      {tipo === 'NUVEM' && (
        <>
          <h2 style={{ marginTop: 18 }}>Certificado em nuvem</h2>
          <div className="campos">
            <label>Provedor<input name="provedor_nuvem" defaultValue={d.provedor_nuvem} placeholder="ex.: BirdID, NeoID, VidaaS" /></label>
            <label>Identificador da conta<input name="conta_nuvem" defaultValue={d.conta_nuvem} /></label>
            <label>Quem tem a credencial de acesso
              <select name="credencial_responsavel_id" defaultValue={d.credencial_responsavel_id ?? ''}><option value="">—</option>
                {pessoas.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select></label>
          </div>
        </>
      )}
      <div className="campos" style={{ marginTop: 12 }}>
        <label className="largo">Observações<textarea name="observacoes" defaultValue={d.observacoes} /></label>
      </div>
      <p style={{ fontSize: 12.5, color: '#5d6779' }}>A senha do certificado e o PIN do token nunca são registrados no sistema.</p>
      <div className="acoes"><button>Salvar certificado</button><a href="/certificados">Cancelar</a></div>
    </form>
  );
}
