export default function ParamControl({label,value,min,max,step,onChange,note,display,compact,disabled}:{label:string;value:number;min:number;max:number;step:number;onChange:(v:number)=>void;note?:string;display?:string;compact?:boolean;disabled?:boolean}){
	const decimalPlaces = step.toString().split('.')[1]?.length ?? 0;
	return <div className={compact?'param compact':'param'}>
		<div className="param-head"><label>{label}</label><input aria-label={label} type="number" value={Number(value.toFixed(decimalPlaces))} min={min} max={max} step={step} disabled={disabled} onChange={e=>onChange(Number(e.target.value))}/></div>
		{display&&<div className="value-label">{display}</div>}
		<input aria-label={`${label} slider`} type="range" value={value} min={min} max={max} step={step} disabled={disabled} onChange={e=>onChange(Number(e.target.value))}/>
		{note&&<small>{note}</small>}
	</div>
}
