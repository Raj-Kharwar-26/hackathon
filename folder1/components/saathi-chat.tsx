'use client';

import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Mic, Send, Sparkles, Square, Volume2 } from 'lucide-react';
import { askSaathi, speakSaathi, transcribeSaathi } from '@/lib/assistant-api';
import type { Locale } from '@/lib/types';

function AssistantReply({text}:{text:string}) {
  const bullets=text.split(/\r?\n/).map(line=>line.trim().replace(/^(?:[-*•]|\d+[.)])\s*/, '')).filter(Boolean);
  return <ul className="assistant-bullets">{(bullets.length>1?bullets:[text]).map((line,index)=><li key={index}>{line}</li>)}</ul>;
}

type ChatMessage = { role: 'assistant' | 'user'; en: string; hi: string; text?: string };
type Props = {
  mode: 'demo' | 'real';
  locale: Locale;
  csrf: string;
  disabled: boolean;
  t: (en: string, hi: string) => string;
  onMessage: (message: string) => void;
  onDemoMessage: (message: string) => { en: string; hi: string };
};

export function SaathiChat({ mode, locale, csrf, disabled, t, onMessage, onDemoMessage }: Props) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([
    { role: 'assistant', en: 'Namaste! I’m your Saathi. Tell me what your business needs, and we’ll take it one step at a time.', hi: 'नमस्ते! मैं आपका साथी हूँ। अपने कारोबार की ज़रूरत बताएं, हम एक-एक कदम साथ लेंगे।' },
  ]);
  const [externalConsent, setExternalConsent] = useState(false);
  const [working, setWorking] = useState(false);
  const [recording, setRecording] = useState(false);
  const [voiceLanguage, setVoiceLanguage] = useState<'auto' | Locale>('auto');
  const [reviewRecording, setReviewRecording] = useState(true);
  const [draftLanguage, setDraftLanguage] = useState<Locale | null>(null);
  const [status, setStatus] = useState('');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, working]);

  useEffect(() => () => {
    if (recorderRef.current?.state === 'recording') {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    streamRef.current?.getTracks().forEach(track => track.stop());
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
  }, []);

  async function replyTo(text: string, speak: boolean, replyLanguage: Locale) {
    const reply = await askSaathi(text, replyLanguage, csrf);
    setMessages(current => [...current, { role: 'assistant', en: '', hi: '', text: reply.reply }]);
    if (speak) {
      try {
        const audio = await speakSaathi(reply.reply, reply.locale, csrf);
        if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
        const url = URL.createObjectURL(audio);
        audioUrlRef.current = url;
        const player = new Audio(url);
        player.onended = () => { URL.revokeObjectURL(url); if (audioUrlRef.current === url) audioUrlRef.current = null; };
        await player.play();
      } catch {
        setStatus(t('Text reply is ready, but local speech output is unavailable. Check the Piper voice setup.', 'लिखित जवाब तैयार है, लेकिन स्थानीय आवाज़ उपलब्ध नहीं है। Piper आवाज़ की सेटिंग जाँचें।'));
      }
    }
  }

  async function submit(value = input, speak = draftLanguage !== null, replyLanguage = draftLanguage ?? locale) {
    const text = value.trim();
    if (!text || text.length > 2000 || recording || disabled || working) return;
    if (mode === 'real' && !externalConsent) {
      setStatus(t('Allow Nemotron processing before sending a message.', 'संदेश भेजने से पहले Nemotron प्रोसेसिंग की अनुमति दें।'));
      return;
    }
    setInput('');
    setDraftLanguage(null);
    setStatus('');
    onMessage(text);
    setMessages(current => [...current, { role: 'user', en: text, hi: text }]);
    if (mode === 'demo') {
      setMessages(current => [...current, { role: 'assistant', ...onDemoMessage(text) }]);
      return;
    }
    setWorking(true);
    try {
      await replyTo(text, speak, replyLanguage);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : t('Saathi could not reply. Try again.', 'साथी जवाब नहीं दे पाए। फिर से कोशिश करें।'));
    } finally {
      setWorking(false);
    }
  }

  async function toggleRecording() {
    if (recording) { recorderRef.current?.stop(); return; }
    if (!externalConsent || disabled || working) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setStatus(t('This browser does not support microphone recording. Type your message instead.', 'इस ब्राउज़र में माइक्रोफ़ोन रिकॉर्डिंग उपलब्ध नहीं है। संदेश टाइप करें।'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4']
        .find(type => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: BlobPart[] = [];
      recorderRef.current = recorder;
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (!blob.size) return;
        setWorking(true);
        setStatus(t('Transcribing speech locally…', 'आवाज़ का स्थानीय रूप से लिप्यंतरण हो रहा है…'));
        try {
          const extension = blob.type.includes('ogg') ? 'ogg' : blob.type.includes('mp4') ? 'mp4' : 'webm';
          const file = new File([blob], `saathi-message.${extension}`, { type: blob.type });
          const result = await transcribeSaathi(file, voiceLanguage, csrf);
          if (!result.transcript.trim()) throw new Error(t('No speech was detected. Try again or type your message.', 'आवाज़ सुनाई नहीं दी। फिर से बोलें या संदेश टाइप करें।'));
          if (result.language !== 'en' && result.language !== 'hi') {
            throw new Error(t('Couldn’t identify Hindi or English. Choose your voice language and record again.', 'भाषा पहचान में नहीं आई। बोलने की भाषा चुनें और फिर से रिकॉर्ड करें।'));
          }
          if (reviewRecording || result.transcript.length > 2000) {
            setDraftLanguage(result.language);
            setInput(result.transcript);
            setStatus(result.transcript.length > 2000
              ? t('Shorten the transcript to 2,000 characters before sending.', 'भेजने से पहले संदेश को 2,000 अक्षरों तक छोटा करें।')
              : t('Check the amount, rate and months. Edit the text or record again, then press Send.', 'रकम, ब्याज दर और महीने जाँचें। ज़रूरत हो तो लिखकर सुधारें या फिर से बोलें, फिर भेजें।'));
          } else {
            setStatus('');
            await submit(result.transcript, true, result.language);
          }
        } catch (error) {
          setStatus(error instanceof Error ? error.message : t('Speech could not be transcribed. Try again or type your message.', 'आवाज़ का लिप्यंतरण नहीं हुआ। फिर से कोशिश करें या संदेश टाइप करें।'));
        } finally {
          setWorking(false);
        }
      };
      recorder.start();
      window.setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, 120000);
      setRecording(true);
      setStatus(t('Listening. Tap stop when you are done.', 'सुन रहा हूँ। पूरा होने पर रोकें दबाएँ।'));
    } catch {
      setStatus(t('Microphone access was blocked. Allow microphone access or type your message.', 'माइक्रोफ़ोन की अनुमति नहीं मिली। अनुमति दें या संदेश टाइप करें।'));
    }
  }

  const enabled = mode === 'demo' || externalConsent;
  return <section className="panel chat-panel">
    <div className="chat-header"><span className="assistant-orb"><Sparkles size={22}/></span><div><h2>{t('Your Saathi','आपका साथी')}</h2><span>{t('Ask a question or speak in English or Hindi','अंग्रेज़ी या हिन्दी में पूछें या बोलें')}</span></div><span className={`chat-provider-badge ${mode === 'demo' ? 'is-demo' : ''}`}>{mode === 'demo' ? t('Demo','डेमो') : t('Nemotron','Nemotron')}</span></div>
    {mode === 'real' && <div className="assistant-consent"><label><input type="checkbox" checked={externalConsent} onChange={event => setExternalConsent(event.target.checked)} disabled={disabled || working}/><span><strong>{t('Allow Nemotron to answer my messages','मेरे संदेशों के जवाब के लिए Nemotron को अनुमति दें')}</strong><small>{t('Only the message or locally transcribed text is sent to your configured Nemotron provider. Audio is transcribed on this server and deleted; no account or transaction data is included. Avoid passwords, OTPs and full account or identity numbers.','केवल संदेश या स्थानीय रूप से लिप्यंतरित पाठ आपके Nemotron प्रदाता को भेजा जाएगा। आवाज़ इस सर्वर पर लिप्यंतरित होकर मिटा दी जाती है; खाते या लेनदेन का डेटा नहीं भेजा जाता। पासवर्ड, OTP और पूरे खाता या पहचान नंबर न लिखें।')}</small></span></label></div>}
    <div className="chat-messages" aria-live="polite" ref={scrollRef}>{messages.map((message, index) => <div className={`message ${message.role}`} key={`${index}-${message.role}`}>{message.role === 'assistant' && <span className="message-avatar"><Sparkles size={15}/></span>}<div>{message.text ? <AssistantReply text={message.text}/> : t(message.en, message.hi)}{message.role === 'assistant' && mode === 'real' && message.text && <span className="spoken-label"><Volume2 size={13}/>{t('Nemotron reply','Nemotron का जवाब')}</span>}</div></div>)}{working && <div className="assistant-working" role="status"><LoaderCircle size={16} className="spin"/>{t('Saathi is preparing a reply…','साथी जवाब तैयार कर रहे हैं…')}</div>}</div>
    {mode === 'real' && <label className="field chat-voice-language">
      <span>{t('Voice language', 'बोलने की भाषा')}</span>
      <select value={voiceLanguage} disabled={recording || working || disabled}
        onChange={event => setVoiceLanguage(event.target.value as 'auto' | Locale)}>
        <option value="auto">{t('Detect automatically', 'अपने आप पहचानें')}</option>
        <option value="hi">हिन्दी</option>
        <option value="en">English</option>
      </select>
    </label>}
    {mode === 'real' && <label className="checkbox chat-voice-language">
      <input type="checkbox" checked={reviewRecording} disabled={working || recording}
        onChange={event => setReviewRecording(event.target.checked)}/>
      {t('Review transcript before sending', 'भेजने से पहले सुना हुआ संदेश जाँचें')}
    </label>}
    {mode === 'demo' && <div className="suggested-replies">{['I need ₹1.5 lakh for inventory','Help me understand loan costs'].map((value,index)=><button disabled={disabled} key={value} onClick={()=>void submit(value)}>{index===0?t(value,'मुझे स्टॉक के लिए ₹1.5 लाख चाहिए'):t(value,'लोन की लागत समझाएं')}</button>)}</div>}
    <form className="chat-composer" onSubmit={event => { event.preventDefault(); void submit(); }}><button className={`chat-mic ${recording ? 'recording' : ''}`} type="button" disabled={mode !== 'real' || !enabled || disabled || working} onClick={()=>void toggleRecording()} aria-label={recording ? t('Stop recording','रिकॉर्डिंग रोकें') : t('Record voice message','आवाज़ रिकॉर्ड करें')} title={recording ? t('Stop recording','रिकॉर्डिंग रोकें') : t('Record a voice message','आवाज़ रिकॉर्ड करें')}>{recording ? <Square size={17}/> : <Mic size={19}/>}</button><input aria-label={t('Message to Saathi','साथी के लिए संदेश')} placeholder={t('Tell Saathi what you have in mind…','साथी को अपनी ज़रूरत बताएं…')} value={input} maxLength={2000} onChange={event=>{ setInput(event.target.value); if (!event.target.value) setDraftLanguage(null); }} disabled={!enabled || disabled || working || recording}/><button disabled={!input.trim() || input.trim().length > 2000 || !enabled || disabled || working || recording} aria-label={t('Send message','संदेश भेजें')}><Send size={19}/></button></form>
    <div className="chat-status" role={status ? 'status' : undefined}>{recording && <span className="recording-dot"/>}{status || (mode === 'demo' ? t('Sample replies use fictional demo data.','नमूना जवाब काल्पनिक डेमो डेटा का उपयोग करते हैं।') : t('Speech recognition and spoken replies run locally. Nemotron only receives the text you send after consent.','आवाज़ पहचान और बोले गए जवाब स्थानीय रूप से चलते हैं। सहमति के बाद Nemotron को केवल भेजा गया पाठ मिलता है।'))}</div>
  </section>;
}
