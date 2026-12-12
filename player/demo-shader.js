// パネルを通る光線と球・環の交点を mm で求め、左右の目で遮蔽が変わるようにする。
export const demoFragment = /* glsl */ `
precision highp float;
uniform vec3 eye;
uniform vec2 panel, pixels;
uniform float time;
out vec4 color;

const vec3 center = vec3(0., 0., -8.);
const float radius = 16.8;
const float miss = 1e5;
float sphere(vec3 origin, vec3 ray, float r) {
  float t = -dot(origin, ray);
  vec3 q = origin + t * ray;
  float d = r*r - dot(q,q);
  return d > 0. && t > 0. ? t - sqrt(d) : miss;
}
float hash(vec2 p) {
  vec3 a = fract(p.xyx * vec3(.1031,.1030,.0973));
  a += dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
vec3 sky(vec2 p) {
  float s = hash(floor(p));
  vec2 d = fract(p) - .12 - .76 * vec2(hash(floor(p)+5.),hash(floor(p)-7.));
  float star = step(.7,s) * exp(-dot(d,d)*1100.) * (.28+.72*fract(27.*s));
  return vec3(.016,.026,.066) + vec3(.043,.089,.15)*exp(-.009*dot(p,p)) + star*vec3(.8,.9,1.);
}
float rings(float r) {
  float gap = smoothstep(.32,.46,abs(r-25.3));
  return smoothstep(19.,20.4,r)*(1.-smoothstep(28.5,29.,r))*gap*
    (.69+.1*sin(r*4.)+.07*sin(r*21.)+.05*sin(r*39.)-.24*step(25.3,r));
}
void main() {
  vec3 ray = normalize(vec3((gl_FragCoord.xy/pixels-.5)*panel,0.)-eye);
  vec3 sun = normalize(vec3(-.65,.78,.52));
  vec3 axis = normalize(vec3(-.44,.79,.43));
  vec3 o = eye-center;
  vec3 rgb = sky((eye.xy-ray.xy*(eye.z+86.)/ray.z)/3.5);
  float depth = sphere(o,ray,radius);
  if (depth < miss) {
    vec3 p = o + ray*depth;
    vec3 n = p/radius;
    float y = dot(n,axis);
    float lon = atan(n.z,n.x) + time*.24;
    float b = y + .01*sin(6.*lon+y*12.) + .004*sin(13.*lon-y*30.);
    float stripes = .48+.27*sin(18.*b)+.16*sin(47.*b)+.065*sin(117.*b)+.035*cos(219.*b);
    vec3 gas = mix(vec3(.68,.33,.19),vec3(1.,.91,.68),stripes);
    gas = mix(gas,vec3(.48,.61,.68),smoothstep(.64,.99,abs(y)));
    float t = -dot(p,axis)/dot(sun,axis);
    float shadow = t > 0. ? rings(length(p+sun*t)) : 0.;
    float rim = pow(max(0.,1.+dot(n,ray)),3.);
    rgb = gas*(.14+1.03*sqrt(max(0.,dot(sun,n)))*(1.-.78*shadow)) + rim*vec3(.16,.24,.31);
  }
  float a = .48*time+.36;
  vec3 moon = vec3(24.*cos(a),-19.*sin(a),19.*sin(a));
  float m = sphere(o-moon,ray,3.);
  if (m < depth) {
    vec3 n = (o+ray*m-moon)/3.;
    float lit = sphere(moon,sun,radius) == miss ? 1. : .12;
    rgb = vec3(.63,.82,1.)*(.21+lit*sqrt(max(0.,dot(n,sun))))*(.95+.05*sin(26.*n.y+sin(n.x*12.)));
    depth = m;
  }
  float t = -dot(o,axis)/dot(ray,axis);
  if (t > 0. && t < depth) {
    vec3 p = o+ray*t;
    float r = length(p);
    float lit = sphere(p,sun,radius) == miss ? 1. : .2;
    rgb = mix(rgb,lit*mix(vec3(1.,.84,.61),vec3(.75,.81,.89),smoothstep(24.,28.,r)),rings(r));
  }
  color = vec4(rgb,1.);
}
`;
